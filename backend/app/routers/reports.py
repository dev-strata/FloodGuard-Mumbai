from __future__ import annotations

import logging
from typing import Any, Literal

from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.config import settings
from app.services.automation import outbox_store
from app.services.security import (
    DEVICE_COOKIE_NAME,
    cookie_security_params,
    create_report_tracking_token,
    is_development_env,
    mint_device_cookie_token,
    optional_notify_client,
    rate_limit_reports,
    require_citizen_or_operator,
    require_operator,
    verify_device_cookie_token,
    verify_report_tracking_token,
)
from app.services.sensors import sensor_store
from app.services.storage_utils import DatabasePersistenceError
from app.services.supabase_db import (
    DuplicateConfirmationError,
    DuplicateReportError,
    IneligibleReportError,
    InvalidReportIdError,
    SelfConfirmationError,
    report_store,
)
from app.services.verification import (
    attach_default_trust_fields,
    cache_report_trust,
    compute_report_trust_score,
    evaluate_corroboration_for_reports,
    evaluate_simulated_sensor_correlations,
)

logger = logging.getLogger("floodguard.reports")
router = APIRouter(prefix="/api", tags=["reports"])


class CreateReportBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    clientReportId: str | None = Field(default=None, max_length=64)
    lat: float = Field(..., ge=settings.mumbai_min_lat, le=settings.mumbai_max_lat)
    lng: float = Field(..., ge=settings.mumbai_min_lng, le=settings.mumbai_max_lng)
    locationName: str = Field(..., min_length=2, max_length=140)
    hazardType: Literal["waterlogging", "drain_overflow", "subway_flood", "road_closure"] = "waterlogging"
    reportedDepthCm: float | None = Field(default=None, ge=0.0, le=250.0, allow_inf_nan=False)
    depthUnknown: bool = False
    description: str = Field(default="", max_length=500)
    vehicleStuck: bool = False
    photoBase64: str | None = Field(default=None, max_length=1000000)
    captureSource: Literal["live_camera", "gallery", "none"] = "none"
    capturedAt: str | None = Field(default=None, max_length=64)
    imageMetadata: dict[str, Any] | None = None
    anonymous: bool = True
    reporterName: str | None = Field(default=None, max_length=80)

    @field_validator("locationName", "description")
    @classmethod
    def sanitize_text(cls, v: str) -> str:
        return v.replace("<", "").replace(">", "").strip()

    @model_validator(mode="after")
    def validate_depth_consistency(self) -> "CreateReportBody":
        if self.depthUnknown and self.reportedDepthCm is not None:
            raise ValueError(
                "Conflicting depth fields: reportedDepthCm must be omitted when depthUnknown is true."
            )
        return self


class TransitionReportBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    targetStatus: Literal["corroborated", "verified", "resolved", "rejected"]
    operatorNotes: str = Field(default="", max_length=400)

    @field_validator("operatorNotes")
    @classmethod
    def sanitize_notes(cls, v: str) -> str:
        return v.replace("<", "").replace(">", "").strip()


def _ensure_device_cookie(
    request: Request, response: Response, fg_device_token: str | None
) -> str:
    """Verify existing anonymous signed device cookie or mint a new HttpOnly one."""
    if fg_device_token:
        hashed = verify_device_cookie_token(fg_device_token)
        if hashed:
            return hashed
    cookie_val, hashed = mint_device_cookie_token()
    sec = cookie_security_params(request)
    response.set_cookie(
        key=DEVICE_COOKIE_NAME,
        value=cookie_val,
        max_age=86400 * 30,
        httponly=True,
        samesite=str(sec["samesite"]),
        secure=bool(sec["secure"]),
        path="/",
    )
    return hashed


@router.get("/reports")
async def list_public_reports(
    request: Request,
    response: Response,
    include_simulated: bool = Query(default=False),
    fg_device_token: str | None = Cookie(default=None, alias=DEVICE_COOKIE_NAME),
):
    """Public sanitised report feed: omits operator_notes, internal history, clientReportId, creator hashes, and raw photo URLs."""
    _ensure_device_cookie(request, response, fg_device_token)
    reports = [
        {
            "reporterName": "Anonymous Citizen",
            **attach_default_trust_fields(r),
        }
        for r in report_store.list_active_reports(include_closed=False, include_operator_details=False)
    ]
    out: dict = {"reports": reports}
    if include_simulated:
        sensors = sensor_store.list_active_sensors()
        out["simulatedCorrelations"] = evaluate_simulated_sensor_correlations(reports, sensors)
    return out


@router.get("/reports/track", dependencies=[Depends(require_citizen_or_operator)])
async def track_citizen_reports(
    tokens: str | None = Query(default=None, max_length=4000),
    ids: str | None = Query(default=None, max_length=1500),
):
    """
    Receipt-bound report tracking endpoint.
    Requires HMAC-signed trackingToken receipts returned at report submission time;
    rejects raw report ID enumeration (`?ids=...`) with HTTP 403 to prevent IDOR.
    """
    if ids is not None and not tokens:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Signed tracking tokens are required; report IDs alone cannot access report tracking.",
        )
    if not tokens:
        return {"reports": []}

    raw_tokens = [s.strip() for s in tokens.split(",") if s.strip()][:25]
    verified_ids: list[str] = []
    for tok in raw_tokens:
        rid = verify_report_tracking_token(tok)
        if rid:
            verified_ids.append(rid)

    if raw_tokens and not verified_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid or forged report tracking tokens.",
        )

    try:
        tracked = [
            {"reporterName": "Anonymous Citizen", **attach_default_trust_fields(r)}
            for r in report_store.track_reports_by_ids(verified_ids)
        ]
        return {"reports": tracked}
    except DatabasePersistenceError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Report tracking service is temporarily unavailable.",
        )


@router.get("/reports/admin", dependencies=[Depends(require_operator)])
async def list_admin_reports(include_closed: bool = Query(default=False)):
    """Operator-only report list with full audit history, notes, and simulated scenario correlation overlays."""
    reports = [
        {
            "reporterName": "Anonymous Citizen",
            **attach_default_trust_fields(r),
        }
        for r in report_store.list_active_reports(include_closed=include_closed, include_operator_details=True)
    ]
    sensors = sensor_store.list_active_sensors()
    return {
        "reports": reports,
        "simulatedCorrelations": evaluate_simulated_sensor_correlations(reports, sensors),
    }


@router.post("/reports", dependencies=[Depends(require_citizen_or_operator), Depends(rate_limit_reports)])
async def create_report(
    body: CreateReportBody,
    request: Request,
    response: Response,
    fg_device_token: str | None = Cookie(default=None, alias=DEVICE_COOKIE_NAME),
    notify_client_hash: str | None = Depends(optional_notify_client),
):
    creator_hash = _ensure_device_cookie(request, response, fg_device_token)
    active_before = report_store.list_active_reports(include_operator_details=True)
    try:
        record, deduplicated = report_store.create_report(
            body.model_dump(exclude={"captureSource", "capturedAt", "imageMetadata", "anonymous", "reporterName"}),
            creator_token_hash=creator_hash,
            creator_notify_hash=notify_client_hash,
        )
    except DuplicateReportError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        )
    except DatabasePersistenceError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Failed to store citizen report persistently. Please retry.",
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
            except (DatabasePersistenceError, InvalidReportIdError) as exc:
                logger.warning("Automatic corroboration could not update report %s (%s).", rep_id, type(exc).__name__)

    sanitized = report_store._normalize_record(record, include_operator_details=False)
    sanitized["clientReportId"] = record.get("clientReportId")
    trust_data = await compute_report_trust_score(
        {**sanitized, "id": record["id"], "creatorTokenHash": creator_hash},
        active_reports=active_before,
        reporter_id=creator_hash,
        capture_source=body.captureSource,
        captured_at=body.capturedAt,
        photo_base64=body.photoBase64,
        image_metadata=body.imageMetadata,
    )
    clean_name = (body.reporterName or "").replace("<", "").replace(">", "").strip()
    display_reporter = "Anonymous Citizen" if body.anonymous else (clean_name or "Citizen Reporter")
    trust_data["anonymous"] = body.anonymous
    trust_data["reporterName"] = display_reporter
    cache_report_trust(record["id"], trust_data)
    sanitized.update(trust_data)
    tracking_token = create_report_tracking_token(record["id"])
    if not deduplicated:
        outbox_store.enqueue_event(
            event_key=f"report.created:{record['id']}",
            event_type="report.created",
            entity_id=record["id"],
            payload={
                "reportId": record["id"],
                "ward": sanitized.get("ward"),
                "hazardType": sanitized.get("hazardType"),
                "severity": sanitized.get("severity"),
                "evidenceStatus": sanitized.get("evidenceStatus"),
                "createdAt": sanitized.get("createdAt"),
            },
        )
    return {"report": sanitized, "trackingToken": tracking_token, "deduplicated": deduplicated}


@router.post("/reports/{report_id}/transition", dependencies=[Depends(require_operator)])
async def transition_report_status(report_id: str, body: TransitionReportBody):
    try:
        updated = report_store.transition_status(
            report_id,
            body.targetStatus,
            actor="civic_operator",
            operator_notes=body.operatorNotes,
        )
    except InvalidReportIdError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    if not updated:
        raise HTTPException(status_code=404, detail="Report not found")
    ev_type = "report.transition"
    if updated.get("evidenceStatus") == "verified":
        ev_type = (
            "road_closure.recorded"
            if updated.get("hazardType") in ("road_closure", "subway_flood")
            else "report.verified"
        )
    outbox_store.enqueue_event(
        event_key=f"{ev_type}:{report_id}:{body.targetStatus}:{updated.get('operationalStatus')}",
        event_type=ev_type,
        entity_id=report_id,
        payload={
            "reportId": report_id,
            "ward": updated.get("ward"),
            "hazardType": updated.get("hazardType"),
            "evidenceStatus": updated.get("evidenceStatus"),
            "operationalStatus": updated.get("operationalStatus"),
        },
    )
    return {"report": attach_default_trust_fields(updated)}


@router.post("/reports/{report_id}/upvote", dependencies=[Depends(require_citizen_or_operator), Depends(rate_limit_reports)])
async def upvote_report(
    report_id: str,
    fg_device_token: str | None = Cookie(default=None, alias=DEVICE_COOKIE_NAME),
):
    voter_hash = verify_device_cookie_token(fg_device_token)
    if not voter_hash:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Signed anonymous device cookie required before confirming an observation.",
        )
    try:
        updated = report_store.upvote_report(report_id, voter_hash=voter_hash)
    except InvalidReportIdError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except SelfConfirmationError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except (DuplicateConfirmationError, IneligibleReportError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    except DatabasePersistenceError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Report confirmation persistence is temporarily unavailable.",
        )
    if not updated:
        raise HTTPException(status_code=404, detail="Report not found")
    if int(updated.get("upvotes", 1)) >= 3:
        outbox_store.enqueue_event(
            event_key=f"report.confirmation_threshold:{report_id}",
            event_type="report.confirmation_threshold",
            entity_id=report_id,
            payload={
                "reportId": report_id,
                "ward": updated.get("ward"),
                "upvotes": updated.get("upvotes"),
                "evidenceStatus": updated.get("evidenceStatus"),
            },
        )
    return {"report": attach_default_trust_fields(updated)}
