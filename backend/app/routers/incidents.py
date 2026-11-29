from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field

from app.config import settings
from app.services.incidents import InvalidTransitionError, incident_store
from app.services.security import require_operator

router = APIRouter(prefix="/api", tags=["incidents"])


class CreateIncidentBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=3, max_length=140)
    locationName: str = Field(..., min_length=2, max_length=140)
    ward: str = Field(default="Mumbai", max_length=16)
    lat: float = Field(..., ge=settings.mumbai_min_lat, le=settings.mumbai_max_lat)
    lng: float = Field(..., ge=settings.mumbai_min_lng, le=settings.mumbai_max_lng)
    severity: Literal["low", "moderate", "high", "severe"] = "high"
    triggerReason: str = Field(default="Operator/Corroborated alert", max_length=300)
    evidenceClassification: Literal["predicted_risk", "reported", "corroborated", "verified"] = "predicted_risk"
    dataFreshness: Literal["live", "cached", "stale", "simulated", "offline"] = "live"
    linkedReportIds: list[str] = Field(default_factory=list)
    linkedSensorIds: list[str] = Field(default_factory=list)
    assignedTask: str = Field(default="", max_length=200)
    assignedTeam: str = Field(default="", max_length=120)
    operatorNotes: str = Field(default="", max_length=400)
    isSimulated: bool = False


class TransitionIncidentBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    targetStatus: Literal["reviewing", "acknowledged", "assigned", "in_progress", "resolved", "rejected"]
    assignedTask: str | None = Field(default=None, max_length=200)
    assignedTeam: str | None = Field(default=None, max_length=120)
    operatorNotes: str = Field(default="", max_length=400)
    observedFloodOutcome: bool | None = None


@router.get("/incidents")
async def list_incidents(status_filter: str | None = Query(default=None, alias="status")):
    return {"incidents": incident_store.list_incidents(status_filter=status_filter)}


@router.post("/incidents", dependencies=[Depends(require_operator)])
async def create_incident(body: CreateIncidentBody):
    inc = incident_store.create_incident(body.model_dump(), actor="civic_operator")
    return {"incident": inc}


@router.post("/incidents/{incident_id}/transition", dependencies=[Depends(require_operator)])
async def transition_incident(incident_id: str, body: TransitionIncidentBody):
    try:
        updated = incident_store.transition_incident(
            incident_id,
            body.targetStatus,
            actor="civic_operator",
            assigned_task=body.assignedTask,
            assigned_team=body.assignedTeam,
            operator_notes=body.operatorNotes,
            observed_flood_outcome=body.observedFloodOutcome,
        )
    except InvalidTransitionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    if not updated:
        raise HTTPException(status_code=404, detail="Incident not found")
    return {"incident": updated}
