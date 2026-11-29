from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.config import settings
from app.services.hydrology import classify_severity

IST = timezone(timedelta(hours=5, minutes=30))


class CitizenReportStore:
    """
    PostGIS-backed citizen flood report repository via Supabase REST/client,
    with automatic local JSON spatial store fallback when Supabase keys are unset.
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

    def _load_or_seed_local(self) -> None:
        if self._local_path.exists():
            try:
                self._memory_reports = json.loads(self._local_path.read_text(encoding="utf-8"))
                return
            except Exception:
                pass

        now = datetime.now(IST)
        self._memory_reports = [
            {
                "id": "rep-seed-hindmata",
                "lat": 19.0078,
                "lng": 72.8425,
                "locationName": "Hindmata Cinema Junction, Dadar East",
                "ward": "F/S",
                "reportedDepthCm": 34.0,
                "severity": "deep",
                "description": "Ankle-to-knee waterlogging near Hindmata pillar; sedans turning back toward Dadar TT flyover.",
                "vehicleStuck": True,
                "reporterName": "Rohan Deshmukh",
                "contactNumber": "+91 98204 11290",
                "photoUrl": None,
                "upvotes": 14,
                "verified": True,
                "createdAt": (now - timedelta(minutes=18)).isoformat(),
                "expiresAt": (now + timedelta(hours=3)).isoformat(),
            },
            {
                "id": "rep-seed-milan",
                "lat": 19.0837,
                "lng": 72.8407,
                "locationName": "Milan Subway West Entry",
                "ward": "H/W",
                "reportedDepthCm": 46.0,
                "severity": "critical",
                "description": "Subway sump overwhelmed during rising tide; water above bumper level inside underpass.",
                "vehicleStuck": True,
                "reporterName": "Priya Nair",
                "contactNumber": "+91 98192 44810",
                "photoUrl": None,
                "upvotes": 22,
                "verified": True,
                "createdAt": (now - timedelta(minutes=11)).isoformat(),
                "expiresAt": (now + timedelta(hours=3)).isoformat(),
            },
            {
                "id": "rep-seed-sion",
                "lat": 19.0432,
                "lng": 72.8615,
                "locationName": "Sion Railway Station Rd (East)",
                "ward": "F/N",
                "reportedDepthCm": 22.0,
                "severity": "deep",
                "description": "Slow moving water near Sion Circle; buses moving via flyover lane.",
                "vehicleStuck": False,
                "reporterName": "Imran Shaikh",
                "contactNumber": "+91 97691 30512",
                "photoUrl": None,
                "upvotes": 7,
                "verified": True,
                "createdAt": (now - timedelta(minutes=26)).isoformat(),
                "expiresAt": (now + timedelta(hours=3)).isoformat(),
            },
        ]
        self._persist_local()

    def _persist_local(self) -> None:
        try:
            self._local_path.parent.mkdir(parents=True, exist_ok=True)
            self._local_path.write_text(json.dumps(self._memory_reports, indent=2), encoding="utf-8")
        except Exception:
            pass

    def list_active_reports(self) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                now_iso = datetime.now(IST).isoformat()
                res = (
                    self._client.table("flood_reports")
                    .select("*")
                    .gt("expires_at", now_iso)
                    .order("created_at", desc=True)
                    .limit(50)
                    .execute()
                )
                rows = res.data or []
                return [
                    {
                        "id": str(row["id"]),
                        "lat": float(row["lat"]),
                        "lng": float(row["lng"]),
                        "locationName": row["location_name"],
                        "ward": row.get("ward", "Mumbai"),
                        "reportedDepthCm": float(row["reported_depth_cm"]),
                        "severity": row.get("severity") or classify_severity(float(row["reported_depth_cm"])),
                        "description": row.get("description", ""),
                        "vehicleStuck": bool(row.get("vehicle_stuck", False)),
                        "reporterName": row.get("reporter_name") or "Anonymous Citizen",
                        "contactNumber": row.get("contact_number") or "",
                        "photoUrl": row.get("photo_url"),
                        "upvotes": int(row.get("upvotes", 1)),
                        "verified": bool(row.get("verified", True)),
                        "createdAt": row["created_at"],
                        "expiresAt": row["expires_at"],
                    }
                    for row in rows
                ]
            except Exception:
                pass

        # Return active in-memory/local reports sorted newest-first
        now = datetime.now(IST)
        active = []
        for r in self._memory_reports:
            try:
                exp = datetime.fromisoformat(r["expiresAt"])
                if exp > now:
                    active.append(r)
            except Exception:
                active.append(r)
        return sorted(active, key=lambda x: x["createdAt"], reverse=True)

    def create_report(self, payload: dict[str, Any]) -> dict[str, Any]:
        now = datetime.now(IST)
        depth_cm = round(float(payload["reportedDepthCm"]), 1)
        lat = float(payload["lat"])
        lng = float(payload["lng"])
        ward = self._infer_ward(lat, lng)
        severity = classify_severity(depth_cm)
        report_id = str(uuid.uuid4())[:12]

        photo_url = None
        if payload.get("photoBase64"):
            # Store data URL or upload to Supabase Storage bucket if configured
            raw_b64 = str(payload["photoBase64"])
            if raw_b64.startswith("data:image"):
                photo_url = raw_b64[:300000]  # keep safe bounded size
            else:
                photo_url = f"data:image/jpeg;base64,{raw_b64[:300000]}"

        reporter_name = str(payload.get("reporterName") or "").strip() or "Anonymous Citizen"
        contact_number = str(payload.get("contactNumber") or "").strip()

        record = {
            "id": report_id,
            "lat": lat,
            "lng": lng,
            "locationName": str(payload.get("locationName") or "Citizen Reported Spot"),
            "ward": ward,
            "reportedDepthCm": depth_cm,
            "severity": severity,
            "description": str(payload.get("description") or "Citizen waterlogging hazard report."),
            "vehicleStuck": bool(payload.get("vehicleStuck", False)),
            "reporterName": reporter_name,
            "contactNumber": contact_number,
            "photoUrl": photo_url,
            "upvotes": 1,
            "verified": True,
            "createdAt": now.isoformat(),
            "expiresAt": (now + timedelta(hours=3)).isoformat(),
        }

        if self._client is not None:
            try:
                self._client.table("flood_reports").insert(
                    {
                        "lat": lat,
                        "lng": lng,
                        "geom": f"SRID=4326;POINT({lng} {lat})",
                        "location_name": record["locationName"],
                        "ward": ward,
                        "reported_depth_cm": depth_cm,
                        "severity": severity,
                        "description": record["description"],
                        "vehicle_stuck": record["vehicleStuck"],
                        "reporter_name": reporter_name,
                        "contact_number": contact_number,
                        "photo_url": photo_url,
                        "upvotes": 1,
                        "verified": True,
                        "created_at": record["createdAt"],
                        "expires_at": record["expiresAt"],
                    }
                ).execute()
            except Exception:
                pass

        self._memory_reports.insert(0, record)
        self._persist_local()
        return record

    def upvote_report(self, report_id: str) -> dict[str, Any] | None:
        for r in self._memory_reports:
            if r["id"] == report_id:
                r["upvotes"] = int(r.get("upvotes", 1)) + 1
                self._persist_local()
                return r
        return None


report_store = CitizenReportStore()
