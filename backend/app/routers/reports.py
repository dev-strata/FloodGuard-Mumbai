from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.config import settings
from app.services.security import rate_limit_reports
from app.services.supabase_db import DuplicateReportError, report_store

router = APIRouter(prefix="/api", tags=["reports"])


class CreateReportBody(BaseModel):
    # Strictly forbid unknown/PII fields such as reporterName, contactNumber, email, phone
    model_config = ConfigDict(extra="forbid")

    clientReportId: str | None = Field(default=None, max_length=64)
    lat: float = Field(..., ge=settings.mumbai_min_lat, le=settings.mumbai_max_lat)
    lng: float = Field(..., ge=settings.mumbai_min_lng, le=settings.mumbai_max_lng)
    locationName: str = Field(..., min_length=2, max_length=140)
    hazardType: Literal["waterlogging", "drain_overflow", "subway_flood", "road_closure"] = "waterlogging"
    reportedDepthCm: float = Field(..., ge=0.0, le=250.0)
    description: str = Field(default="", max_length=500)
    vehicleStuck: bool = False
    photoBase64: str | None = Field(default=None, max_length=350000)

    @field_validator("locationName", "description")
    @classmethod
    def sanitize_text(cls, v: str) -> str:
        return v.replace("<", "").replace(">", "").strip()


@router.get("/reports")
async def list_reports():
    return {"reports": report_store.list_active_reports()}


@router.post("/reports", dependencies=[Depends(rate_limit_reports)])
async def create_report(body: CreateReportBody):
    try:
        record, deduplicated = report_store.create_report(body.model_dump())
    except DuplicateReportError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        )
    return {"report": record, "deduplicated": deduplicated}


@router.post("/reports/{report_id}/upvote", dependencies=[Depends(rate_limit_reports)])
async def upvote_report(report_id: str):
    updated = report_store.upvote_report(report_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Report not found")
    return {"report": updated}
