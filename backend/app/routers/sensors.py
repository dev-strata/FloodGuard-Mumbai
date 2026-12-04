from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.config import settings
from app.services.security import require_civic_operator
from app.services.sensors import sensor_store
from app.services.storage_utils import DatabasePersistenceError
from app.services.supabase_db import report_store
from app.services.verification import evaluate_simulated_sensor_correlations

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
async def list_simulated_sensors(request: Request):
    sensors = sensor_store.list_active_sensors()
    reports = report_store.list_active_reports(include_operator_details=False)
    g = getattr(request.app.state, "road_graph", None)
    correlations = evaluate_simulated_sensor_correlations(reports, sensors, g=g)
    return {
        "isSimulatedOnly": True,
        "count": len(sensors),
        "sensors": sensors,
        "simulatedCorrelations": correlations,
    }


@router.post("/sensors/ingest", dependencies=[Depends(require_civic_operator)])
async def ingest_simulated_sensor(request: Request, body: IngestSimulatedSensorBody):
    try:
        reading = sensor_store.ingest_reading(body.model_dump(), actor="civic_operator")
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    # Simulated sensors NEVER mutate real citizen report evidenceStatus; compute ephemeral correlations only
    g = getattr(request.app.state, "road_graph", None)
    reports = report_store.list_active_reports(include_operator_details=False)
    sensors = sensor_store.list_active_sensors()
    correlations = evaluate_simulated_sensor_correlations(reports, sensors, g=g)

    return {
        "sensor": reading,
        "simulatedCorrelations": correlations,
        "corroboratedReportIds": [],  # Real citizen reports are never upgraded by simulated sensors
    }


@router.delete("/sensors", dependencies=[Depends(require_civic_operator)])
async def clear_simulated_sensors():
    try:
        cleared = sensor_store.clear(actor="civic_operator")
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"cleared": cleared}
