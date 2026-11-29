from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.services.supabase_db import report_store

router = APIRouter(prefix="/api", tags=["reports"])


class CreateReportBody(BaseModel):
    lat: float
    lng: float
    locationName: str
    reportedDepthCm: float
    description: str = ""
    vehicleStuck: bool = False
    reporterName: str = "Anonymous Citizen"
    contactNumber: str = ""
    photoBase64: str | None = None


@router.get("/reports")
async def list_reports():
    return {"reports": report_store.list_active_reports()}


@router.post("/reports")
async def create_report(body: CreateReportBody):
    record = report_store.create_report(body.model_dump())
    return {"report": record}


@router.post("/reports/{report_id}/upvote")
async def upvote_report(report_id: str):
    updated = report_store.upvote_report(report_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Report not found")
    return {"report": updated}
