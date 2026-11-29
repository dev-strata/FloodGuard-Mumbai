from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.config import settings
from app.services.security import rate_limit_reports, require_operator
from app.services.sensors import sensor_store
from app.services.storage_utils import DatabasePersistenceError
from app.services.supabase_db import DuplicateReportError, report_store
from app.services.verification import (
    evaluate_corroboration_for_reports,
    evaluate_simulated_sensor_correlations,
)

router = APIRouter(prefix="/api", tags=["reports"])


class CreateReportBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    clientReportId: str | None = Field(default=None, max_length=64)
    lat: float = Field(..., ge=settings.mumbai_min_lat, le=settings.mumbai_max_lat)
    lng: float = Field(..., ge=settings.mumbai_min_lng, le=settings.mumbai_max_lng)
    locationName: str = Field(..., min_length=2, max_length=140)
    hazardType: Literal["waterlogging", "drain_overflow", "subway_flood", "road_closure"] = "waterlogging"
    reportedDepthCm: float = Field(..., ge=0.0, le=250.0)
    description: str = Field(default="", max_length=500)
    vehicleStuck: bool = False
    photoBase64: str | None = Field(default=None, max_length=450000)

    @field_validator("locationName", "description")
    @classmethod
    def sanitize_text(cls, v: str) -> str:
        return v.replace("<", "").replace(">", "").strip()


class TransitionReportBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    targetStatus: Literal["corroborated", "verified", "resolved", "rejected"]
    operatorNotes: str = Field(default="", max_length=400)

    @field_validator("operatorNotes")
    @classmethod
    def sanitize_notes(cls, v: str) -> str:
        return v.replace("<", "").replace(">", "").strip()


@router.get("/reports")
async def list_public_reports(include_simulated: bool = Query(default=False)):
    """Public sanitised report feed: omits operator_notes, internal history, clientReportId, and raw photo URLs."""
    reports = report_store.list_active_reports(include_closed=False, include_operator_details=False)
    out: dict = {"reports": reports}
    if include_simulated:
        sensors = sensor_store.list_active_sensors()
        out["simulatedCorrelations"] = evaluate_simulated_sensor_correlations(reports, sensors)
    return out


@router.get("/reports/admin", dependencies=[Depends(require_operator)])
async def list_admin_reports(include_closed: bool = Query(default=False)):
    """Operator-only report list with full audit history, notes, and simulated scenario correlation overlays."""
    reports = report_store.list_active_reports(include_closed=include_closed, include_operator_details=True)
    sensors = sensor_store.list_active_sensors()
    return {
        "reports": reports,
        "simulatedCorrelations": evaluate_simulated_sensor_correlations(reports, sensors),
    }


@router.post("/reports", dependencies=[Depends(rate_limit_reports)])
async def create_report(body: CreateReportBody):
    try:
        record, deduplicated = report_store.create_report(body.model_dump())
    except DuplicateReportError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        )

    if not deduplicated:
        # Multi-report corroboration ONLY across real active citizen submissions (never simulated sensors)
        reports = report_store.list_active_reports(include_operator_details=True)
        for rep_id, reason in evaluate_corroboration_for_reports(reports):
            try:
                updated = report_store.transition_status(
                    rep_id,
                    "corroborated",
                    actor="multi_report_matcher",
                    corroboration_reason=reason,
                )
                if updated and rep_id == record["id"]:
                    record = updated
            except DatabasePersistenceError:
                pass

    sanitized = report_store._normalize_record(record, include_operator_details=False)
    sanitized["clientReportId"] = record.get("clientReportId")
    return {"report": sanitized, "deduplicated": deduplicated}


@router.post("/reports/{report_id}/transition", dependencies=[Depends(require_operator)])
async def transition_report_status(report_id: str, body: TransitionReportBody):
    try:
        updated = report_store.transition_status(
            report_id,
            body.targetStatus,
            actor="civic_operator",
            operator_notes=body.operatorNotes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    if not updated:
        raise HTTPException(status_code=404, detail="Report not found")
    return {"report": updated}


@router.post("/reports/{report_id}/upvote", dependencies=[Depends(rate_limit_reports)])
async def upvote_report(report_id: str):
    try:
        updated = report_store.upvote_report(report_id)
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if not updated:
        raise HTTPException(status_code=404, detail="Report not found")
    return {"report": updated}
