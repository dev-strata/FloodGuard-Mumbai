from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel

from app.config import settings
from app.services.audit import audit_store
from app.services.emergency import compute_civic_playbook, compute_medical_isolation
from app.services.hydrology import evaluate_graph_hydrology
from app.services.security import (
    OPERATOR_COOKIE_NAME,
    create_operator_session_token,
    is_development_env,
    is_operator_auth_configured,
    require_operator,
    verify_operator_session_token,
    verify_operator_token,
)
from app.services.sensors import sensor_store
from app.services.storage_utils import DatabasePersistenceError, persistence_health
from app.services.supabase_db import report_store
from app.services.weather_tide import resolve_telemetry

router = APIRouter(prefix="/api", tags=["emergency"])


class OperatorLoginBody(BaseModel):
    passcode: str


def _set_operator_cookie(response: Response, session_token: str) -> None:
    response.set_cookie(
        key=OPERATOR_COOKIE_NAME,
        value=session_token,
        max_age=settings.operator_session_ttl_seconds,
        httponly=True,
        samesite="lax",
        secure=not is_development_env(),
        path="/",
    )


@router.post("/auth/operator-login")
@router.post("/auth/operator-verify")
async def login_operator(body: OperatorLoginBody, response: Response):
    if not is_operator_auth_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Operator authentication is not configured safely on the server.",
        )
    if not verify_operator_token(body.passcode.strip()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid operator passcode.",
        )
    session_token, exp_s = create_operator_session_token()
    _set_operator_cookie(response, session_token)
    return {
        "authenticated": True,
        "role": "civic_operator",
        "expiresAt": datetime.fromtimestamp(exp_s, tz=timezone.utc).isoformat(),
    }


@router.get("/auth/operator-session")
async def get_operator_session(
    fg_operator_session: str | None = Cookie(default=None, alias=OPERATOR_COOKIE_NAME),
):
    if not is_operator_auth_configured():
        return {"authenticated": False, "configured": False}
    payload = verify_operator_session_token(fg_operator_session)
    if not payload:
        return {"authenticated": False, "configured": True}
    return {
        "authenticated": True,
        "configured": True,
        "role": payload.get("sub", "civic_operator"),
        "expiresAt": datetime.fromtimestamp(int(payload["exp"]), tz=timezone.utc).isoformat(),
    }


@router.post("/auth/operator-logout")
async def logout_operator(response: Response):
    response.delete_cookie(key=OPERATOR_COOKIE_NAME, path="/")
    return {"authenticated": False}


@router.get("/medical-isolation")
async def get_medical_isolation(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None),
    rainfall_duration_hours: float | None = Query(default=None),
    tide_height_m: float | None = Query(default=None),
    drainage_efficiency_pct: float | None = Query(default=None),
    drain_intervention_boost_pct: float = Query(default=0.0),
    offline_mode: bool = Query(default=False),
    include_simulated: bool = Query(default=False),
):
    g = request.app.state.road_graph
    hospitals = request.app.state.hospitals
    hotspots = request.app.state.hotspots

    telemetry = await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        rainfall_duration_hours=rainfall_duration_hours,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        drain_intervention_boost_pct=drain_intervention_boost_pct,
        offline_mode=offline_mode,
    )
    reports = report_store.list_active_reports(include_operator_details=False)
    sensors = sensor_store.list_active_sensors() if include_simulated else []
    hydro_map = evaluate_graph_hydrology(g, telemetry, reports, sensors=sensors)

    return compute_medical_isolation(
        g, hydro_map, hospitals, hotspots, telemetry, reports, sensors=sensors, allow_simulated=include_simulated
    )


@router.get("/civic-playbook", dependencies=[Depends(require_operator)])
async def get_civic_playbook(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None),
    rainfall_duration_hours: float | None = Query(default=None),
    tide_height_m: float | None = Query(default=None),
    drainage_efficiency_pct: float | None = Query(default=None),
    drain_intervention_boost_pct: float = Query(default=0.0),
    offline_mode: bool = Query(default=False),
    include_simulated: bool = Query(default=True),
):
    hotspots = request.app.state.hotspots
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        rainfall_duration_hours=rainfall_duration_hours,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        drain_intervention_boost_pct=drain_intervention_boost_pct,
        offline_mode=offline_mode,
    )
    reports = report_store.list_active_reports(include_operator_details=True)
    sensors = sensor_store.list_active_sensors() if include_simulated else []
    return compute_civic_playbook(hotspots, telemetry, reports, sensors=sensors)


class AssessmentLogBody(BaseModel):
    actionId: str
    ward: str = "Mumbai"
    targetLocation: str
    decision: str = "reviewed"
    notes: str = ""


@router.get("/audit-log", dependencies=[Depends(require_operator)])
async def get_audit_log(limit: int = Query(default=60, ge=1, le=200)):
    supa_configured = bool(
        settings.supabase_url and (settings.supabase_service_role_key or settings.supabase_anon_key)
    )
    return {
        "entries": audit_store.list_entries(limit=limit),
        "securitySummary": {
            "appEnv": settings.app_env,
            "operatorAuthConfigured": is_operator_auth_configured(),
            "expectedWorkers": settings.expected_workers,
            "reportRateLimitPerMin": settings.report_rate_limit_per_min,
            "persistence": persistence_health.snapshot(supabase_configured=supa_configured),
        },
    }


@router.post("/audit-log/assessment", dependencies=[Depends(require_operator)])
async def record_playbook_assessment(body: AssessmentLogBody):
    try:
        entry = audit_store.record_entry(
            action=f"playbook_{body.decision.strip()[:30]}",
            target_id=body.actionId.strip()[:120],
            operator_role="civic_operator",
            notes=f"Ward {body.ward} ({body.targetLocation}): {body.notes or 'Operator assessment recorded'}",
            strict_db=False,
        )
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"entry": entry}
