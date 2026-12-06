from __future__ import annotations

import json
import math
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.config import settings
from app.services.automation import outbox_store
from app.services.security import require_operator


def _safe_enqueue_rescue_event(event_type: str, entity_type: str, entity_id: str, payload: dict[str, Any]) -> None:
    try:
        outbox_store.enqueue_event(
            event_type=event_type,
            entity_type=entity_type,
            entity_id=entity_id,
            payload=payload,
        )
    except Exception:
        pass

router = APIRouter(prefix="/api/rescue", tags=["rescue"])

_LOCK = threading.RLock()
_STATE_FILE = Path(settings.data_dir) / "local_rescue_state.json"

SosStatus = Literal["STRANDED", "VOLUNTEER_DISPATCHED", "EN_ROUTE", "RESCUED_SAFE"]


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _default_volunteers() -> list[dict[str, Any]]:
    return [
        {
            "id": "vol-dadar-1",
            "name": "Aarav Kulkarni",
            "ward": "G/N (Dadar)",
            "specialty": "Water Rescue & Boat",
            "phone": "+91-98201-44101",
            "status": "AVAILABLE",
            "assignedZoneId": None,
        },
        {
            "id": "vol-kurla-2",
            "name": "Meera Deshmukh",
            "ward": "L (Kurla)",
            "specialty": "Medical & Elderly Evac",
            "phone": "+91-98201-44102",
            "status": "AVAILABLE",
            "assignedZoneId": None,
        },
        {
            "id": "vol-andheri-3",
            "name": "Kabir Shaikh",
            "ward": "K/W (Andheri)",
            "specialty": "Subway & Rope Rescue",
            "phone": "+91-98201-44103",
            "status": "AVAILABLE",
            "assignedZoneId": None,
        },
    ]


def _load_initial_state() -> dict[str, Any]:
    if _STATE_FILE.exists():
        try:
            raw = json.loads(_STATE_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return {
                    "sosRequests": raw.get("sosRequests") or [],
                    "emergencyZones": raw.get("emergencyZones") or [],
                    "volunteers": raw.get("volunteers") or _default_volunteers(),
                    "allSafeBroadcasts": raw.get("allSafeBroadcasts") or [],
                }
        except Exception:
            pass
    return {
        "sosRequests": [],
        "emergencyZones": [],
        "volunteers": _default_volunteers(),
        "allSafeBroadcasts": [],
    }


_STATE: dict[str, Any] = _load_initial_state()


def _persist_state() -> None:
    try:
        _STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        _STATE_FILE.write_text(json.dumps(_STATE, indent=2), encoding="utf-8")
    except Exception:
        pass


def _recalculate_zone_counts(zone: dict[str, Any]) -> None:
    zid = zone["id"]
    linked = [s for s in _STATE["sosRequests"] if s.get("zoneId") == zid]
    stranded_people = sum(int(s.get("peopleCount") or 1) for s in linked)
    rescued_people = sum(
        int(s.get("peopleCount") or 1) for s in linked if s.get("status") == "RESCUED_SAFE"
    )
    zone["strandedCitizensCount"] = stranded_people
    zone["rescuedCitizensCount"] = rescued_people
    zone["allCitizensRescued"] = bool(linked) and all(
        s.get("status") == "RESCUED_SAFE" for s in linked
    )


class CreateSosBody(BaseModel):
    citizenName: str = Field(..., min_length=1, max_length=100)
    ward: str = Field(..., min_length=1, max_length=60)
    lat: float = 19.0178
    lng: float = 72.8432
    peopleCount: int = Field(default=1, ge=1, le=50)
    waterDepthCm: float = Field(default=45.0, ge=0.0, le=300.0)
    needsMedical: bool = False
    note: str = Field(default="", max_length=400)
    landmark: str = Field(default="", max_length=140)
    hazardSeverity: str = Field(default="Knee-Deep", max_length=60)
    immediateNeeds: list[str] = Field(default_factory=list)
    callbackNote: str = Field(default="", max_length=160)


class CreateZoneBody(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    ward: str = Field(..., min_length=1, max_length=60)
    centerLat: float = 19.0178
    centerLng: float = 72.8432
    radiusMeters: int = Field(default=800, ge=100, le=5000)
    severity: Literal["high", "critical", "moderate"] = "critical"
    instructions: str = Field(default="Move to higher ground; rescue team dispatched.", max_length=400)


class DispatchVolunteersBody(BaseModel):
    volunteerIds: list[str] = Field(..., min_length=1)


class UpdateSosStatusBody(BaseModel):
    status: SosStatus


class AssignVolunteerBody(BaseModel):
    volunteerId: str


class RegisterVolunteerBody(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    ward: str = Field(..., min_length=1, max_length=60)
    specialty: str = Field(default="General Flood Rescue", max_length=100)
    phone: str = Field(default="", max_length=32)


@router.get("/state")
async def get_rescue_state() -> dict[str, Any]:
    with _LOCK:
        return {
            "sosRequests": list(_STATE["sosRequests"]),
            "emergencyZones": list(_STATE["emergencyZones"]),
            "volunteers": list(_STATE["volunteers"]),
            "allSafeBroadcasts": list(_STATE["allSafeBroadcasts"]),
        }


@router.post("/volunteers")
async def register_rescue_volunteer(body: RegisterVolunteerBody) -> dict[str, Any]:
    with _LOCK:
        vol = {
            "id": f"vol-{uuid.uuid4().hex[:8]}",
            "name": body.name.strip(),
            "ward": body.ward.strip(),
            "specialty": body.specialty.strip(),
            "phone": body.phone.strip(),
            "status": "AVAILABLE",
            "assignedZoneId": None,
        }
        _STATE["volunteers"].append(vol)
        _persist_state()
        return {"volunteer": vol}


@router.post("/sos")
async def submit_citizen_sos(body: CreateSosBody) -> dict[str, Any]:
    with _LOCK:
        matched_zone_id: str | None = None
        for z in _STATE["emergencyZones"]:
            if z.get("status") != "ACTIVE":
                continue
            dist = _haversine_m(body.lat, body.lng, float(z["centerLat"]), float(z["centerLng"]))
            if dist <= float(z.get("radiusMeters", 800)) or z.get("ward", "").lower() == body.ward.strip().lower():
                matched_zone_id = z["id"]
                break

        sos = {
            "id": f"sos-{uuid.uuid4().hex[:8]}",
            "citizenName": body.citizenName.strip(),
            "ward": body.ward.strip(),
            "lat": body.lat,
            "lng": body.lng,
            "peopleCount": body.peopleCount,
            "waterDepthCm": body.waterDepthCm,
            "needsMedical": body.needsMedical,
            "note": body.note.strip(),
            "landmark": body.landmark.strip(),
            "hazardSeverity": body.hazardSeverity.strip(),
            "immediateNeeds": [str(n).strip() for n in body.immediateNeeds if str(n).strip()],
            "callbackNote": body.callbackNote.strip(),
            "status": "STRANDED",
            "zoneId": matched_zone_id,
            "assignedVolunteerId": None,
            "assignedVolunteerName": None,
            "assignedVolunteerSpecialty": None,
            "assignedVolunteerStatus": None,
            "createdAt": _iso_now(),
        }
        _STATE["sosRequests"].insert(0, sos)
        if matched_zone_id:
            for z in _STATE["emergencyZones"]:
                if z["id"] == matched_zone_id:
                    _recalculate_zone_counts(z)
                    break
        _persist_state()
        _safe_enqueue_rescue_event(
            "rescue.sos_created",
            "sos",
            sos["id"],
            {
                "ward": sos["ward"],
                "landmark": sos["landmark"],
                "hazardSeverity": sos["hazardSeverity"],
                "peopleCount": sos["peopleCount"],
            },
        )
        return {"sos": sos}


@router.post("/zones", dependencies=[Depends(require_operator)])
async def create_emergency_zone(body: CreateZoneBody) -> dict[str, Any]:
    with _LOCK:
        zone = {
            "id": f"zone-{uuid.uuid4().hex[:8]}",
            "name": body.name.strip(),
            "ward": body.ward.strip(),
            "centerLat": body.centerLat,
            "centerLng": body.centerLng,
            "radiusMeters": body.radiusMeters,
            "severity": body.severity,
            "instructions": body.instructions.strip(),
            "status": "ACTIVE",
            "assignedVolunteerIds": [],
            "strandedCitizensCount": 0,
            "rescuedCitizensCount": 0,
            "allCitizensRescued": False,
            "createdAt": _iso_now(),
        }
        for s in _STATE["sosRequests"]:
            if s.get("status") == "RESCUED_SAFE":
                continue
            dist = _haversine_m(float(s["lat"]), float(s["lng"]), body.centerLat, body.centerLng)
            if dist <= body.radiusMeters or str(s.get("ward", "")).lower() == body.ward.strip().lower():
                s["zoneId"] = zone["id"]
        _recalculate_zone_counts(zone)
        _STATE["emergencyZones"].insert(0, zone)
        _persist_state()
        return {"zone": zone}


@router.post("/zones/{zone_id}/dispatch", dependencies=[Depends(require_operator)])
async def dispatch_volunteers_to_zone(zone_id: str, body: DispatchVolunteersBody) -> dict[str, Any]:
    with _LOCK:
        zone = next((z for z in _STATE["emergencyZones"] if z["id"] == zone_id), None)
        if not zone:
            raise HTTPException(status_code=404, detail="Emergency zone not found")

        assigned_vols: list[dict[str, Any]] = []
        for vid in body.volunteerIds:
            vol = next((v for v in _STATE["volunteers"] if v["id"] == vid), None)
            if vol:
                vol["status"] = "ASSIGNED"
                vol["assignedZoneId"] = zone_id
                if vid not in zone["assignedVolunteerIds"]:
                    zone["assignedVolunteerIds"].append(vid)
                assigned_vols.append(vol)

        lead = assigned_vols[0] if assigned_vols else None
        for s in _STATE["sosRequests"]:
            if s.get("zoneId") == zone_id and s.get("status") == "STRANDED":
                s["status"] = "VOLUNTEER_DISPATCHED"
                if lead:
                    s["assignedVolunteerId"] = lead["id"]
                    s["assignedVolunteerName"] = lead["name"]
                    s["assignedVolunteerSpecialty"] = lead["specialty"]
                    s["assignedVolunteerStatus"] = "ASSIGNED"

        _recalculate_zone_counts(zone)
        _persist_state()
        if lead:
            _safe_enqueue_rescue_event(
                "rescue.volunteer_assigned",
                "zone",
                zone_id,
                {
                    "ward": zone.get("ward", ""),
                    "volunteerName": lead.get("name", "Rescue Volunteer"),
                    "specialty": lead.get("specialty", "Field Response"),
                },
            )
        return {"zone": zone}


@router.post("/sos/{sos_id}/assign", dependencies=[Depends(require_operator)])
async def assign_volunteer_to_sos(sos_id: str, body: AssignVolunteerBody) -> dict[str, Any]:
    with _LOCK:
        sos = next((s for s in _STATE["sosRequests"] if s["id"] == sos_id), None)
        if not sos:
            raise HTTPException(status_code=404, detail="SOS request not found")
        vol = next((v for v in _STATE["volunteers"] if v["id"] == body.volunteerId), None)
        if not vol:
            raise HTTPException(status_code=404, detail="Volunteer not found")

        vol["status"] = "ASSIGNED"
        if sos.get("zoneId"):
            vol["assignedZoneId"] = sos["zoneId"]
        if sos.get("status") == "STRANDED":
            sos["status"] = "VOLUNTEER_DISPATCHED"
        sos["assignedVolunteerId"] = vol["id"]
        sos["assignedVolunteerName"] = vol["name"]
        sos["assignedVolunteerSpecialty"] = vol["specialty"]
        sos["assignedVolunteerStatus"] = "ASSIGNED"
        _persist_state()
        _safe_enqueue_rescue_event(
            "rescue.volunteer_assigned",
            "sos",
            sos_id,
            {
                "ward": sos.get("ward", ""),
                "volunteerName": vol.get("name", "Rescue Volunteer"),
                "specialty": vol.get("specialty", "Field Response"),
            },
        )
        return {"sos": sos, "volunteer": vol}


@router.patch("/sos/{sos_id}/status", dependencies=[Depends(require_operator)])
async def update_sos_rescue_status(sos_id: str, body: UpdateSosStatusBody) -> dict[str, Any]:
    with _LOCK:
        sos = next((s for s in _STATE["sosRequests"] if s["id"] == sos_id), None)
        if not sos:
            raise HTTPException(status_code=404, detail="SOS request not found")

        sos["status"] = body.status
        if body.status == "EN_ROUTE":
            sos["assignedVolunteerStatus"] = "EN_ROUTE"
        elif body.status == "RESCUED_SAFE":
            sos["assignedVolunteerStatus"] = "RESCUED_SAFE"
        zid = sos.get("zoneId")
        if zid:
            zone = next((z for z in _STATE["emergencyZones"] if z["id"] == zid), None)
            if zone:
                _recalculate_zone_counts(zone)
        _persist_state()
        _safe_enqueue_rescue_event(
            "rescue.sos_created",
            "sos",
            sos["id"],
            {
                "ward": sos["ward"],
                "landmark": sos["landmark"],
                "hazardSeverity": sos["hazardSeverity"],
                "peopleCount": sos["peopleCount"],
            },
        )
        return {"sos": sos}


@router.post("/zones/{zone_id}/clear-and-broadcast", dependencies=[Depends(require_operator)])
async def clear_zone_and_broadcast_safe(zone_id: str) -> dict[str, Any]:
    with _LOCK:
        zone = next((z for z in _STATE["emergencyZones"] if z["id"] == zone_id), None)
        if not zone:
            raise HTTPException(status_code=404, detail="Emergency zone not found")

        zone["status"] = "CLEARED_SAFE"
        for v in _STATE["volunteers"]:
            if v.get("assignedZoneId") == zone_id:
                v["status"] = "AVAILABLE"
                v["assignedZoneId"] = None

        broadcast = {
            "id": f"safe-{uuid.uuid4().hex[:8]}",
            "zoneId": zone_id,
            "zoneName": zone["name"],
            "ward": zone["ward"],
            "rescuedCount": int(zone.get("rescuedCitizensCount") or 0),
            "message": f"Emergency Zone '{zone['name']}' ({zone['ward']}) cleared. All citizens reported safe.",
            "clearedAt": _iso_now(),
        }
        _STATE["allSafeBroadcasts"].insert(0, broadcast)
        _persist_state()
        _safe_enqueue_rescue_event(
            "rescue.all_safe_broadcast",
            "zone",
            zone_id,
            {
                "ward": broadcast["ward"],
                "zoneName": broadcast["zoneName"],
                "message": broadcast["message"],
            },
        )
        return {"zone": zone, "broadcast": broadcast}
