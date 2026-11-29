from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field

from app.config import settings
from app.services.security import require_operator
from app.services.sensors import sensor_store
from app.services.supabase_db import report_store
from app.services.verification import evaluate_corroboration_for_reports

router = APIRouter(prefix="/api", tags=["sensors"])


class IngestSimulatedSensorBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    deviceId: str = Field(..., min_length=2, max_length=64)
    locationName: str = Field(..., min_length=2, max_length=140)
    lat: float = Field(..., ge=settings.mumbai_min_lat, le=settings.mumbai_max_lat)
    lng: float = Field(..., ge=settings.mumbai_min_lng, le=settings.mumbai_max_lng)
    depthCm: float = Field(..., ge=0.0, le=250.0)
    thresholdCm: float = Field(default=25.0, ge=5.0, le=150.0)
    ward: str | None = Field(default=None, max_length=16)


@router.get("/sensors")
async def list_simulated_sensors():
    sensors = sensor_store.list_active_sensors()
    return {
        "isSimulatedOnly": True,
        "count": len(sensors),
        "sensors": sensors,
    }


@router.post("/sensors/ingest", dependencies=[Depends(require_operator)])
async def ingest_simulated_sensor(request: Request, body: IngestSimulatedSensorBody):
    reading = sensor_store.ingest_reading(body.model_dump())

    # Trigger corroboration check on existing 'reported' citizen submissions
    g = getattr(request.app.state, "road_graph", None)
    reports = report_store.list_active_reports()
    sensors = sensor_store.list_active_sensors()
    upgrades = evaluate_corroboration_for_reports(reports, sensors, g=g)
    corroborated_ids: list[str] = []
    for rep_id, reason in upgrades:
        updated = report_store.transition_status(
            rep_id,
            "corroborated",
            actor="verification_engine",
            corroboration_reason=reason,
        )
        if updated:
            corroborated_ids.append(rep_id)

    return {
        "sensor": reading,
        "corroboratedReportIds": corroborated_ids,
    }


@router.delete("/sensors", dependencies=[Depends(require_operator)])
async def clear_simulated_sensors():
    cleared = sensor_store.clear()
    return {"cleared": cleared}
