from __future__ import annotations

import base64
import binascii
import math
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.config import settings
from app.services.hydrology import classify_severity, haversine_m
from app.services.storage_utils import (
    DatabasePersistenceError,
    atomic_read_json,
    atomic_write_json,
    persistence_health,
)

IST = timezone(timedelta(hours=5, minutes=30))
ALLOWED_HAZARD_TYPES = {"waterlogging", "drain_overflow", "subway_flood", "road_closure"}
ALLOWED_EVIDENCE_STATUSES = {"reported", "corroborated", "verified", "rejected"}
ALLOWED_OPERATIONAL_STATUSES = {"active", "resolved"}
MAX_IMAGE_BYTES = 300 * 1024


class DuplicateReportError(Exception):
    """Raised when a near-identical report was just submitted at the same spot."""


def _strip_jpeg_app_markers(raw: bytes) -> bytes:
    """Remove JPEG APP1..APP15 segments (EXIF GPS/camera metadata) while preserving image scan data."""
    if len(raw) < 4 or raw[:2] != b"\xff\xd8":
        raise ValueError("Invalid JPEG header")
    out = bytearray(b"\xff\xd8")
    i = 2
    n = len(raw)
    while i < n:
        if raw[i] != 0xFF:
            out.extend(raw[i:])
            break
        while i < n and raw[i] == 0xFF:
            i += 1
        if i >= n:
            break
        marker = raw[i]
        i += 1
        if marker == 0xD9:  # EOI
            out.extend(b"\xff\xd9")
            break
        if marker == 0xDA:  # SOS: copy remaining entropy-coded scan untouched
            out.extend(b"\xff\xda")
            out.extend(raw[i:])
            break
        if marker == 0x00 or (0xD0 <= marker <= 0xD7):
            out.extend(bytes([0xFF, marker]))
            continue
        if i + 2 > n:
            break
        seg_len = int.from_bytes(raw[i : i + 2], "big")
        if seg_len < 2 or i + seg_len > n:
            raise ValueError("Corrupt JPEG segment length")
        # Drop APP1 (EXIF/XMP) .. APP15 (0xE1..0xEF) and COM (0xFE) metadata
        if not ((0xE1 <= marker <= 0xEF) or marker == 0xFE):
            out.extend(bytes([0xFF, marker]))
            out.extend(raw[i : i + seg_len])
        i += seg_len
    return bytes(out)


def _strip_png_metadata_chunks(raw: bytes) -> bytes:
    """Remove PNG eXIf/tEXt/iTXt/zTXt/tIME metadata chunks while keeping IHDR/PLTE/IDAT/IEND."""
    sig = b"\x89PNG\r\n\x1a\n"
    if not raw.startswith(sig):
        raise ValueError("Invalid PNG signature")
    out = bytearray(sig)
    i = len(sig)
    n = len(raw)
    drop_types = {b"eXIf", b"tEXt", b"iTXt", b"zTXt", b"tIME"}
    while i + 12 <= n:
        length = int.from_bytes(raw[i : i + 4], "big")
        ctype = raw[i + 4 : i + 8]
        total = 12 + length
        if i + total > n:
            raise ValueError("Corrupt PNG chunk length")
        if ctype not in drop_types:
            out.extend(raw[i : i + total])
        i += total
        if ctype == b"IEND":
            break
    return bytes(out)


def sanitize_uploaded_image_base64(raw_b64: str | None) -> str | None:
    """
    Validate MIME/magic bytes, enforce <= 300 KB size, and strip EXIF/text metadata
    so uploaded street photos cannot leak GPS EXIF coordinates or camera serials.
    """
    if not raw_b64:
        return None
    s = raw_b64.strip()
    mime = "image/jpeg"
    b64_part = s
    if s.startswith("data:"):
        if "," not in s:
            raise ValueError("Malformed data URL image upload.")
        header, b64_part = s.split(",", 1)
        header_l = header.lower()
        if "image/png" in header_l:
            mime = "image/png"
        elif "image/jpeg" in header_l or "image/jpg" in header_l:
            mime = "image/jpeg"
        elif "image/webp" in header_l:
            mime = "image/webp"
        else:
            raise ValueError("Unsupported image format. Allowed: JPEG, PNG, WebP.")

    try:
        decoded = base64.b64decode(b64_part, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Invalid base64 image payload.") from exc

    if len(decoded) > MAX_IMAGE_BYTES:
        raise ValueError("Uploaded image exceeds 300 KB limit.")

    if decoded.startswith(b"\xff\xd8"):
        cleaned = _strip_jpeg_app_markers(decoded)
        mime = "image/jpeg"
    elif decoded.startswith(b"\x89PNG\r\n\x1a\n"):
        cleaned = _strip_png_metadata_chunks(decoded)
        mime = "image/png"
    elif mime == "image/webp" and decoded[:4] == b"RIFF" and decoded[8:12] == b"WEBP":
        cleaned = decoded
    else:
        raise ValueError("Image bytes do not match supported JPEG, PNG, or WebP signatures.")

    encoded = base64.b64encode(cleaned).decode("ascii")
    return f"data:{mime};base64,{encoded}"


class CitizenReportStore:
    """
    Hybrid PostgreSQL / local-atomic-JSON report repository.
    Strictly separates evidence verification (`reported`/`corroborated`/`verified`/`rejected`)
    from operational resolution (`operationalStatus`: `active`/`resolved`).
    """

    def __init__(self) -> None:
        self._client = None
        self._local_path = Path(settings.data_dir) / "local_reports.json"
        self._memory_reports: list[dict[str, Any]] = []
        self._init_supabase()
        self._load_or_seed_local()

    def _init_supabase(self) -> None:
        if settings.supabase_url and (settings.supabase_service_role_key or settings.supabase_anon_key):
            try:
                from supabase import create_client

                key = settings.supabase_service_role_key or settings.supabase_anon_key
                self._client = create_client(settings.supabase_url, key)
            except Exception as exc:
                persistence_health.record_db_failure("reports.init_supabase", exc, is_write=False)
                self._client = None

    def _infer_ward(self, lat: float, lng: float) -> str:
        if lat < 18.95:
            return "A"
        if lat < 19.02:
            return "G/S" if lng < 72.835 else "F/S"
        if lat < 19.06:
            return "H/W" if lng < 72.85 else "F/N"
        if lat < 19.10:
            return "H/W" if lng < 72.855 else "L"
        if lat < 19.15:
            return "K/W" if lng < 72.865 else "S"
        return "P/N" if lat < 19.20 else "R/N"

    def _normalize_record(self, record: dict[str, Any], *, include_operator_details: bool = True) -> dict[str, Any]:
        clean = dict(record)
        for pii_k in ("reporterName", "contactNumber", "reporter_name", "contact_number"):
            clean.pop(pii_k, None)

        raw_ev = str(clean.get("evidenceStatus") or ("verified" if clean.get("verified") else "reported"))
        op_status = str(clean.get("operationalStatus") or "active")

        if raw_ev == "resolved":
            op_status = "resolved"
            if clean.get("verifiedAt") or clean.get("verified") is True:
                raw_ev = "verified"
            elif clean.get("corroborationReason") and "Simulated Sensor" not in str(clean.get("corroborationReason")):
                raw_ev = "corroborated"
            else:
                raw_ev = "reported"

        if raw_ev not in ALLOWED_EVIDENCE_STATUSES:
            raw_ev = "reported"
        if op_status not in ALLOWED_OPERATIONAL_STATUSES:
            op_status = "active"

        clean["evidenceStatus"] = raw_ev
        clean["operationalStatus"] = op_status
        clean["verified"] = raw_ev == "verified"
        has_photo = bool(clean.get("photoUrl"))
        clean["hasPhoto"] = has_photo

        if include_operator_details:
            clean.setdefault("corroborationReason", None)
            clean.setdefault("operatorNotes", "")
            clean.setdefault("verifiedAt", None)
            clean.setdefault("resolvedAt", None)
            clean.setdefault(
                "statusHistory",
                [{"status": raw_ev, "timestamp": clean.get("createdAt", ""), "actor": "citizen"}],
            )
        else:
            # Strip operator-internal notes, audit timeline, client deduplication tokens, and private photo blobs from public reads
            clean.pop("operatorNotes", None)
            clean.pop("statusHistory", None)
            clean.pop("clientReportId", None)
            clean.pop("photoUrl", None)

        return clean

    def _row_to_report(self, row: dict[str, Any], *, include_operator_details: bool = True) -> dict[str, Any]:
        record = {
            "id": str(row["id"]),
            "clientReportId": row.get("client_report_id"),
            "lat": float(row["lat"]),
            "lng": float(row["lng"]),
            "locationName": row["location_name"],
            "ward": row.get("ward", "Mumbai"),
            "hazardType": row.get("hazard_type", "waterlogging"),
            "reportedDepthCm": float(row["reported_depth_cm"]),
            "severity": row.get("severity") or classify_severity(float(row["reported_depth_cm"])),
            "description": row.get("description", ""),
            "vehicleStuck": bool(row.get("vehicle_stuck", False)),
            "photoUrl": row.get("photo_url"),
            "upvotes": int(row.get("upvotes", 1)),
            "evidenceStatus": row.get("evidence_status") or ("verified" if row.get("verified") else "reported"),
            "operationalStatus": row.get("operational_status") or "active",
            "corroborationReason": row.get("corroboration_reason"),
            "operatorNotes": row.get("operator_notes", ""),
            "verifiedAt": row.get("verified_at"),
            "resolvedAt": row.get("resolved_at"),
            "statusHistory": row.get("status_history") or [],
            "verified": bool(row.get("verified", False)),
            "createdAt": row["created_at"],
            "expiresAt": row["expires_at"],
        }
        return self._normalize_record(record, include_operator_details=include_operator_details)

    def _load_or_seed_local(self) -> None:
        raw = atomic_read_json(self._local_path, None)
        if isinstance(raw, list):
            self._memory_reports = [self._normalize_record(r, include_operator_details=True) for r in raw]
            return

        now = datetime.now(IST)
        t1 = (now - timedelta(minutes=18)).isoformat()
        t2 = (now - timedelta(minutes=11)).isoformat()
        t3 = (now - timedelta(minutes=26)).isoformat()
        self._memory_reports = [
            {
                "id": "rep-seed-hindmata",
                "clientReportId": "seed-hindmata-001",
                "lat": 19.0078,
                "lng": 72.8425,
                "locationName": "Hindmata Cinema Junction, Dadar East",
                "ward": "F/S",
                "hazardType": "waterlogging",
                "reportedDepthCm": 34.0,
                "severity": "deep",
                "description": "Ankle-to-knee waterlogging near Hindmata pillar; sedans turning back toward Dadar TT flyover.",
                "vehicleStuck": True,
                "photoUrl": None,
                "upvotes": 14,
                "evidenceStatus": "reported",
                "operationalStatus": "active",
                "corroborationReason": None,
                "operatorNotes": "",
                "verifiedAt": None,
                "resolvedAt": None,
                "statusHistory": [{"status": "reported", "timestamp": t1, "actor": "citizen"}],
                "verified": False,
                "createdAt": t1,
                "expiresAt": (now + timedelta(hours=3)).isoformat(),
            },
            {
                "id": "rep-seed-milan",
                "clientReportId": "seed-milan-001",
                "lat": 19.0837,
                "lng": 72.8407,
                "locationName": "Milan Subway West Entry",
                "ward": "H/W",
                "hazardType": "subway_flood",
                "reportedDepthCm": 46.0,
                "severity": "critical",
                "description": "Subway sump overwhelmed during rising tide; water above bumper level inside underpass.",
                "vehicleStuck": True,
                "photoUrl": None,
                "upvotes": 22,
                "evidenceStatus": "reported",
                "operationalStatus": "active",
                "corroborationReason": None,
                "operatorNotes": "",
                "verifiedAt": None,
                "resolvedAt": None,
                "statusHistory": [{"status": "reported", "timestamp": t2, "actor": "citizen"}],
                "verified": False,
                "createdAt": t2,
                "expiresAt": (now + timedelta(hours=3)).isoformat(),
            },
            {
                "id": "rep-seed-sion",
                "clientReportId": "seed-sion-001",
                "lat": 19.0432,
                "lng": 72.8615,
                "locationName": "Sion Railway Station Rd (East)",
                "ward": "F/N",
                "hazardType": "waterlogging",
                "reportedDepthCm": 22.0,
                "severity": "deep",
                "description": "Slow moving water near Sion Circle; buses moving via flyover lane.",
                "vehicleStuck": False,
                "photoUrl": None,
                "upvotes": 7,
                "evidenceStatus": "reported",
                "operationalStatus": "active",
                "corroborationReason": None,
                "operatorNotes": "",
                "verifiedAt": None,
                "resolvedAt": None,
                "statusHistory": [{"status": "reported", "timestamp": t3, "actor": "citizen"}],
                "verified": False,
                "createdAt": t3,
                "expiresAt": (now + timedelta(hours=3)).isoformat(),
            },
        ]
        self._persist_local()

    def _persist_local(self) -> None:
        atomic_write_json(
            self._local_path,
            [self._normalize_record(r, include_operator_details=True) for r in self._memory_reports],
        )

    def list_active_reports(
        self,
        include_closed: bool = False,
        *,
        include_operator_details: bool = True,
    ) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                now_iso = datetime.now(IST).isoformat()
                res = (
                    self._client.table("flood_reports")
                    .select(
                        "id, client_report_id, lat, lng, location_name, ward, hazard_type, "
                        "reported_depth_cm, severity, description, vehicle_stuck, photo_url, "
                        "upvotes, evidence_status, operational_status, corroboration_reason, operator_notes, "
                        "verified_at, resolved_at, status_history, verified, created_at, expires_at"
                    )
                    .gt("expires_at", now_iso)
                    .order("created_at", desc=True)
                    .limit(100)
                    .execute()
                )
                out = []
                for row in (res.data or []):
                    item = self._row_to_report(row, include_operator_details=include_operator_details)
                    if not include_closed and (
                        item["evidenceStatus"] == "rejected" or item["operationalStatus"] == "resolved"
                    ):
                        continue
                    out.append(item)
                return out
            except Exception as exc:
                persistence_health.record_db_failure("reports.list_active_reports", exc, is_write=False)

        now = datetime.now(IST)
        active = []
        for r in self._memory_reports:
            clean = self._normalize_record(r, include_operator_details=include_operator_details)
            if not include_closed and (
                clean["evidenceStatus"] == "rejected" or clean["operationalStatus"] == "resolved"
            ):
                continue
            try:
                exp = datetime.fromisoformat(clean["expiresAt"])
                if exp.tzinfo is None:
                    exp = exp.replace(tzinfo=IST)
                if exp > now:
                    active.append(clean)
            except Exception:
                active.append(clean)
        return sorted(active, key=lambda x: x["createdAt"], reverse=True)

    def create_report(self, payload: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        now = datetime.now(IST)
        client_report_id = (str(payload.get("clientReportId") or "").strip()) or None
        lat = float(payload["lat"])
        lng = float(payload["lng"])
        depth_cm = round(float(payload["reportedDepthCm"]), 1)
        if not (math.isfinite(lat) and math.isfinite(lng) and math.isfinite(depth_cm)):
            raise ValueError("Report coordinates and depth must be finite numbers.")

        hazard_type = str(payload.get("hazardType") or "waterlogging").strip().lower()
        if hazard_type not in ALLOWED_HAZARD_TYPES:
            hazard_type = "waterlogging"

        # 1. Check idempotency across Postgres first (if configured), then local fallback cache
        if client_report_id and self._client is not None:
            try:
                existing_res = (
                    self._client.table("flood_reports")
                    .select("*")
                    .eq("client_report_id", client_report_id)
                    .limit(1)
                    .execute()
                )
                rows = existing_res.data or []
                if rows:
                    return self._row_to_report(rows[0], include_operator_details=True), True
            except Exception as exc:
                persistence_health.record_db_failure("reports.lookup_client_id", exc, is_write=False)

        if client_report_id:
            for existing in self._memory_reports:
                if existing.get("clientReportId") == client_report_id:
                    return self._normalize_record(existing, include_operator_details=True), True

        for existing in self.list_active_reports():
            try:
                created = datetime.fromisoformat(existing["createdAt"])
                if created.tzinfo is None:
                    created = created.replace(tzinfo=IST)
                age_s = (now - created).total_seconds()
            except Exception:
                age_s = 9999
            if age_s <= 300:
                dist = haversine_m(lat, lng, float(existing["lat"]), float(existing["lng"]))
                if dist <= 75.0 and abs(float(existing["reportedDepthCm"]) - depth_cm) <= 5.0:
                    raise DuplicateReportError(
                        "A nearly identical report was already filed at this location within the last 5 minutes."
                    )

        ward = self._infer_ward(lat, lng)
        severity = classify_severity(depth_cm)
        report_id = str(uuid.uuid4())
        photo_url = sanitize_uploaded_image_base64(payload.get("photoBase64"))

        now_iso = now.isoformat()
        record = {
            "id": report_id,
            "clientReportId": client_report_id,
            "lat": lat,
            "lng": lng,
            "locationName": str(payload.get("locationName") or "Citizen Reported Spot").strip()[:140],
            "ward": ward,
            "hazardType": hazard_type,
            "reportedDepthCm": depth_cm,
            "severity": severity,
            "description": str(payload.get("description") or "Citizen waterlogging hazard report.").strip()[:500],
            "vehicleStuck": bool(payload.get("vehicleStuck", False)),
            "photoUrl": photo_url,
            "hasPhoto": bool(photo_url),
            "upvotes": 1,
            "evidenceStatus": "reported",
            "operationalStatus": "active",
            "corroborationReason": None,
            "operatorNotes": "",
            "verifiedAt": None,
            "resolvedAt": None,
            "statusHistory": [{"status": "reported", "timestamp": now_iso, "actor": "citizen"}],
            "verified": False,
            "createdAt": now_iso,
            "expiresAt": (now + timedelta(hours=3)).isoformat(),
            "persistenceStatus": "supabase_postgres" if self._client is not None else "local_json_fallback",
        }

        if self._client is not None:
            try:
                ins = (
                    self._client.table("flood_reports")
                    .insert(
                        {
                            "id": report_id,
                            "client_report_id": client_report_id,
                            "lat": lat,
                            "lng": lng,
                            "geom": f"SRID=4326;POINT({lng} {lat})",
                            "location_name": record["locationName"],
                            "ward": ward,
                            "hazard_type": hazard_type,
                            "reported_depth_cm": depth_cm,
                            "severity": severity,
                            "description": record["description"],
                            "vehicle_stuck": record["vehicleStuck"],
                            "photo_url": photo_url,
                            "upvotes": 1,
                            "evidence_status": "reported",
                            "operational_status": "active",
                            "status_history": record["statusHistory"],
                            "verified": False,
                            "created_at": record["createdAt"],
                            "expires_at": record["expiresAt"],
                        }
                    )
                    .execute()
                )
                rows = ins.data or []
                if rows:
                    record = self._row_to_report(rows[0], include_operator_details=True)
                    record["persistenceStatus"] = "supabase_postgres"
            except Exception as exc:
                persistence_health.record_db_failure("reports.create_report", exc, is_write=True)
                record["persistenceStatus"] = "degraded_local_fallback"

        self._memory_reports.insert(0, record)
        self._persist_local()
        return self._normalize_record(record, include_operator_details=True), False

    def transition_status(
        self,
        report_id: str,
        target_status: str,
        *,
        actor: str = "civic_operator",
        operator_notes: str = "",
        corroboration_reason: str | None = None,
    ) -> dict[str, Any] | None:
        if target_status not in ALLOWED_EVIDENCE_STATUSES and target_status != "resolved":
            raise ValueError(f"Unsupported report status transition: {target_status}")

        is_operational_resolve = target_status == "resolved"
        target_ev: str | None = None if is_operational_resolve else target_status
        target_op: str | None = "resolved" if is_operational_resolve else None

        if self._client is not None:
            # Prefer atomic PL/pgSQL RPC when present; fall back to explicit transactional two-step Postgres UPDATE + audit INSERT
            try:
                rpc_res = self._client.rpc(
                    "transition_flood_report_atomic",
                    {
                        "p_report_id": report_id,
                        "p_target_evidence_status": target_ev,
                        "p_target_operational_status": target_op,
                        "p_actor": actor,
                        "p_operator_notes": operator_notes.strip()[:400],
                        "p_corroboration_reason": corroboration_reason,
                    },
                ).execute()
                row = rpc_res.data
                if isinstance(row, list) and row:
                    row = row[0]
                if isinstance(row, dict):
                    return self._row_to_report(row, include_operator_details=True)
            except Exception as rpc_exc:
                err_msg = str(rpc_exc)
                if "REPORT_NOT_FOUND" in err_msg:
                    return None
                if "INVALID_" in err_msg:
                    raise ValueError(err_msg) from rpc_exc

                # Fallback when migration RPC is not yet installed in Postgres: explicit UPDATE + audit log
                try:
                    existing_res = (
                        self._client.table("flood_reports").select("*").eq("id", report_id).limit(1).execute()
                    )
                    rows = existing_res.data or []
                    if not rows:
                        return None
                    curr = self._row_to_report(rows[0], include_operator_details=True)
                    if target_ev == "rejected" or curr["evidenceStatus"] != "rejected":
                        now_iso = datetime.now(IST).isoformat()
                        new_ev = target_ev or curr["evidenceStatus"]
                        new_op = target_op or curr["operationalStatus"]
                        hist = list(curr.get("statusHistory") or [])
                        hist.append(
                            {
                                "status": target_status,
                                "timestamp": now_iso,
                                "actor": actor,
                                "notes": operator_notes or corroboration_reason or "",
                            }
                        )
                        update_payload: dict[str, Any] = {
                            "evidence_status": new_ev,
                            "operational_status": new_op,
                            "verified": new_ev == "verified",
                            "status_history": hist,
                        }
                        if new_ev == "verified" and not curr.get("verifiedAt"):
                            update_payload["verified_at"] = now_iso
                        if new_op == "resolved":
                            update_payload["resolved_at"] = now_iso
                        if corroboration_reason:
                            update_payload["corroboration_reason"] = corroboration_reason
                        if operator_notes:
                            update_payload["operator_notes"] = operator_notes.strip()[:400]

                        upd_res = (
                            self._client.table("flood_reports")
                            .update(update_payload)
                            .eq("id", report_id)
                            .execute()
                        )
                        if not upd_res.data:
                            raise DatabasePersistenceError("PostgreSQL report update returned no updated row.")
                        self._client.table("operator_audit_log").insert(
                            {
                                "action": f"report_{target_status}",
                                "target_id": report_id,
                                "operator_role": actor,
                                "notes": (operator_notes or corroboration_reason or "")[:400],
                            }
                        ).execute()
                        return self._row_to_report(upd_res.data[0], include_operator_details=True)
                    raise ValueError("Cannot transition a rejected report to another evidence state.")
                except DatabasePersistenceError as db_exc:
                    persistence_health.record_db_failure("reports.transition_status", db_exc, is_write=True)
                    raise
                except ValueError:
                    raise
                except Exception as exc:
                    persistence_health.record_db_failure("reports.transition_status", exc, is_write=True)
                    raise DatabasePersistenceError(
                        "Failed to persist report verification state transition to PostgreSQL."
                    ) from exc

        now_iso = datetime.now(IST).isoformat()
        for r in self._memory_reports:
            if r["id"] == report_id:
                curr = self._normalize_record(r, include_operator_details=True)
                if curr["evidenceStatus"] == "rejected" and target_ev and target_ev != "rejected":
                    raise ValueError("Cannot transition a rejected report to another evidence state.")

                if is_operational_resolve:
                    r["operationalStatus"] = "resolved"
                    r["resolvedAt"] = now_iso
                else:
                    r["evidenceStatus"] = target_status
                    r["verified"] = target_status == "verified"
                    if target_status == "verified" and not r.get("verifiedAt"):
                        r["verifiedAt"] = now_iso
                if corroboration_reason:
                    r["corroborationReason"] = corroboration_reason
                if operator_notes:
                    r["operatorNotes"] = operator_notes.strip()[:400]

                hist = list(curr.get("statusHistory") or [])
                hist.append(
                    {
                        "status": target_status,
                        "timestamp": now_iso,
                        "actor": actor,
                        "notes": operator_notes or corroboration_reason or "",
                    }
                )
                r["statusHistory"] = hist
                self._persist_local()
                return self._normalize_record(r, include_operator_details=True)
        return None

    def upvote_report(self, report_id: str) -> dict[str, Any] | None:
        if self._client is not None:
            try:
                existing = self._client.table("flood_reports").select("*").eq("id", report_id).limit(1).execute()
                rows = existing.data or []
                if not rows:
                    return None
                next_votes = int(rows[0].get("upvotes", 1)) + 1
                upd = (
                    self._client.table("flood_reports")
                    .update({"upvotes": next_votes})
                    .eq("id", report_id)
                    .execute()
                )
                if upd.data:
                    return self._row_to_report(upd.data[0], include_operator_details=False)
            except Exception as exc:
                persistence_health.record_db_failure("reports.upvote_report", exc, is_write=True)
                raise DatabasePersistenceError("Failed to persist report upvote to PostgreSQL.") from exc

        for r in self._memory_reports:
            if r["id"] == report_id:
                r["upvotes"] = int(r.get("upvotes", 1)) + 1
                self._persist_local()
                return self._normalize_record(r, include_operator_details=False)
        return None


report_store = CitizenReportStore()
