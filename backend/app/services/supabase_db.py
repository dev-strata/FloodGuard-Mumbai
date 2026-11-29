from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.config import settings
from app.services.hydrology import classify_severity, haversine_m

IST = timezone(timedelta(hours=5, minutes=30))

ALLOWED_HAZARD_TYPES = {"waterlogging", "drain_overflow", "subway_flood", "road_closure"}


class DuplicateReportError(Exception):
    """Raised when a near-identical report was already filed recently at the same spot."""


class CitizenReportStore:
    """
    PostGIS-backed citizen flood report repository via Supabase (using backend service-role
    or configured key), with local JSON spatial store fallback when Supabase is unset/offline.
    Stores ZERO PII (no names, no contact numbers).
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
            except Exception:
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

    def _strip_pii(self, record: dict[str, Any]) -> dict[str, Any]:
        """Defensively strip any legacy PII fields before returning or persisting."""
        clean = dict(record)
        clean.pop("reporterName", None)
        clean.pop("contactNumber", None)
        clean.pop("reporter_name", None)
        clean.pop("contact_number", None)
        return clean

    def _load_or_seed_local(self) -> None:
        if self._local_path.exists():
            try:
                raw = json.loads(self._local_path.read_text(encoding="utf-8"))
                self._memory_reports = [self._strip_pii(r) for r in raw]
                return
            except Exception:
                pass

        now = datetime.now(IST)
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
                "verified": False,
                "createdAt": (now - timedelta(minutes=18)).isoformat(),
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
                "verified": False,
                "createdAt": (now - timedelta(minutes=11)).isoformat(),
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
                "verified": False,
                "createdAt": (now - timedelta(minutes=26)).isoformat(),
                "expiresAt": (now + timedelta(hours=3)).isoformat(),
            },
        ]
        self._persist_local()

    def _persist_local(self) -> None:
        try:
            self._local_path.parent.mkdir(parents=True, exist_ok=True)
            self._local_path.write_text(
                json.dumps([self._strip_pii(r) for r in self._memory_reports], indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass

    def list_active_reports(self) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                now_iso = datetime.now(IST).isoformat()
                res = (
                    self._client.table("flood_reports")
                    .select(
                        "id, client_report_id, lat, lng, location_name, ward, hazard_type, "
                        "reported_depth_cm, severity, description, vehicle_stuck, photo_url, "
                        "upvotes, verified, created_at, expires_at"
                    )
                    .gt("expires_at", now_iso)
                    .order("created_at", desc=True)
                    .limit(50)
                    .execute()
                )
                rows = res.data or []
                if rows:
                    return [
                        {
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
                            "verified": bool(row.get("verified", False)),
                            "createdAt": row["created_at"],
                            "expiresAt": row["expires_at"],
                        }
                        for row in rows
                    ]
            except Exception:
                pass

        now = datetime.now(IST)
        active = []
        for r in self._memory_reports:
            try:
                exp = datetime.fromisoformat(r["expiresAt"])
                if exp > now:
                    active.append(self._strip_pii(r))
            except Exception:
                active.append(self._strip_pii(r))
        return sorted(active, key=lambda x: x["createdAt"], reverse=True)

    def create_report(self, payload: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        """
        Validate, deduplicate by clientReportId (idempotent), prevent near-duplicate spam,
        and persist non-PII citizen flood reports. Returns (record, deduplicated).
        """
        now = datetime.now(IST)
        client_report_id = (str(payload.get("clientReportId") or "").strip()) or None
        lat = float(payload["lat"])
        lng = float(payload["lng"])
        depth_cm = round(float(payload["reportedDepthCm"]), 1)
        hazard_type = str(payload.get("hazardType") or "waterlogging").strip().lower()
        if hazard_type not in ALLOWED_HAZARD_TYPES:
            hazard_type = "waterlogging"

        # 1. Idempotent deduplication by clientReportId
        if client_report_id:
            for existing in self._memory_reports:
                if existing.get("clientReportId") == client_report_id:
                    return self._strip_pii(existing), True

        # 2. Spatial/temporal near-duplicate suppression (within 75m and 5 min with similar depth)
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
        report_id = str(uuid.uuid4())[:12]

        photo_url = None
        if payload.get("photoBase64"):
            raw_b64 = str(payload["photoBase64"])
            if raw_b64.startswith("data:image"):
                photo_url = raw_b64[:300000]
            else:
                photo_url = f"data:image/jpeg;base64,{raw_b64[:300000]}"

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
            "upvotes": 1,
            "verified": False,  # Citizen submissions stay unverified until corroborated/reviewed
            "createdAt": now.isoformat(),
            "expiresAt": (now + timedelta(hours=3)).isoformat(),
        }

        if self._client is not None:
            try:
                self._client.table("flood_reports").insert(
                    {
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
                        "verified": False,
                        "created_at": record["createdAt"],
                        "expires_at": record["expiresAt"],
                    }
                ).execute()
            except Exception:
                # Local spatial store preserves continuity if Supabase RLS blocks anon write or DB is offline
                pass

        self._memory_reports.insert(0, record)
        self._persist_local()
        return record, False

    def upvote_report(self, report_id: str) -> dict[str, Any] | None:
        for r in self._memory_reports:
            if r["id"] == report_id:
                r["upvotes"] = int(r.get("upvotes", 1)) + 1
                self._persist_local()
                return self._strip_pii(r)
        return None


report_store = CitizenReportStore()
