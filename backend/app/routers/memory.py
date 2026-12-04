from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from app.config import settings
from app.services.hydrology import MODEL_VERSION
from app.services.memory import memory_store
from app.services.security import require_operator
from app.services.storage_utils import DatabasePersistenceError

router = APIRouter(prefix="/api/memory", tags=["memory"])


class RecordSnapshotBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ward: str = Field(..., max_length=16)
    targetName: str = Field(..., max_length=140)
    lat: float = Field(..., ge=settings.mumbai_min_lat, le=settings.mumbai_max_lat)
    lng: float = Field(..., ge=settings.mumbai_min_lng, le=settings.mumbai_max_lng)
    riskScore: float = Field(..., ge=0.0, le=100.0)
    riskCategory: Literal["low", "moderate", "high", "severe"]
    modelVersion: str = Field(default=MODEL_VERSION, max_length=40)
    horizon: str = Field(default="0-6h", max_length=20)
    dataFreshness: Literal["live", "cached", "stale", "partial", "simulated", "offline", "invalid_timestamp"] = "live"
    isSimulated: bool = False


class RecordOutcomeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    predictionSnapshotId: str | None = None
    incidentId: str | None = None
    ward: str = Field(..., max_length=16)
    locationName: str = Field(..., max_length=140)
    predictedRiskScore: float = Field(..., ge=0.0, le=100.0)
    actualFloodOccurred: bool
    outcomeSource: Literal["operator_outcome", "verified_report"] = "operator_outcome"
    isSimulated: bool = False


@router.get("/archive")
async def get_flood_archive():
    return memory_store.get_archive()


@router.post("/snapshots", dependencies=[Depends(require_operator)])
async def create_prediction_snapshot(body: RecordSnapshotBody):
    try:
        snap = memory_store.record_prediction_snapshot(
            ward=body.ward,
            target_name=body.targetName,
            lat=body.lat,
            lng=body.lng,
            risk_score=body.riskScore,
            risk_category=body.riskCategory,
            model_version=body.modelVersion,
            horizon=body.horizon,
            data_freshness=body.dataFreshness,
            is_simulated=body.isSimulated,
            actor="civic_operator",
        )
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"snapshot": snap}


@router.post("/outcomes", dependencies=[Depends(require_operator)])
async def create_incident_outcome(body: RecordOutcomeBody):
    try:
        outcome = memory_store.record_outcome(
            ward=body.ward,
            location_name=body.locationName,
            predicted_risk_score=body.predictedRiskScore,
            actual_flood_occurred=body.actualFloodOccurred,
            prediction_snapshot_id=body.predictionSnapshotId,
            incident_id=body.incidentId,
            outcome_source=body.outcomeSource,
            is_simulated=body.isSimulated,
            actor="civic_operator",
        )
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"outcome": outcome}


@router.get("/evaluation")
async def get_evaluation_metrics():
    return memory_store.evaluate_predictions()
