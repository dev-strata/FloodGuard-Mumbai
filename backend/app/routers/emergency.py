from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from cachetools import TTLCache
from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.config import settings
from app.services.audit import audit_store
from app.services.emergency import compute_civic_playbook, compute_medical_isolation
from app.services.hydrology import evaluate_graph_hydrology
from app.services.incidents import incident_store
from app.services.memory import memory_store
from app.services.security import (
    OPERATOR_COOKIE_NAME,
    cookie_security_params,
    create_operator_session_token,
    is_development_env,
    is_operator_auth_configured,
    rate_limit_auth,
    require_civic_operator,
    require_emergency_operator,
    require_operator,
    resolve_client_ip,
    verify_operator_session_token,
    verify_operator_token,
)
from app.services.sensors import sensor_store
from app.services.storage_utils import DatabasePersistenceError, persistence_health
from app.services.supabase_db import report_store
from app.services.weather_tide import resolve_telemetry

router = APIRouter(prefix="/api", tags=["emergency"])
_ISOLATION_CACHE: TTLCache[tuple, dict[str, Any]] = TTLCache(maxsize=32, ttl=300)


class OperatorLoginBody(BaseModel):
    passcode: str
    workspace: Literal["civic", "emergency"] = "civic"


def _set_operator_cookie(request: Request, response: Response, session_token: str) -> None:
    sec = cookie_security_params(request)
    response.set_cookie(
        key=OPERATOR_COOKIE_NAME,
        value=session_token,
        max_age=settings.operator_session_ttl_seconds,
        httponly=True,
        samesite=str(sec["samesite"]),
        secure=bool(sec["secure"]),
        path="/",
    )


@router.post("/auth/operator-login", dependencies=[Depends(rate_limit_auth)])
@router.post("/auth/operator-verify", dependencies=[Depends(rate_limit_auth)])
async def login_operator(body: OperatorLoginBody, request: Request, response: Response):
    if not is_operator_auth_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Operator authentication is not configured safely on the server.",
        )
    peer = resolve_client_ip(request)
    role = verify_operator_token(body.passcode.strip(), workspace=body.workspace)
    if not role:
        try:
            audit_store.record_entry(
                action="operator_login_failed",
                target_id=None,
                operator_role="unauthenticated",
                notes=f"Invalid {body.workspace} operator passcode attempt from {peer}.",
                strict_db=False,
            )
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid operator passcode.",
        )
    session_token, exp_s = create_operator_session_token(role=role)
    _set_operator_cookie(request, response, session_token)
    try:
        audit_store.record_entry(
            action="operator_login_succeeded",
            target_id="operator_session",
            operator_role=role,
            notes=f"Signed HttpOnly session issued for {body.workspace} on {request.url.hostname or 'unknown'}.",
            strict_db=False,
        )
    except Exception:
        pass
    return {
        "authenticated": True,
        "role": role,
        "expiresAt": datetime.fromtimestamp(exp_s, tz=timezone.utc).isoformat(),
    }


@router.get("/auth/operator-session")
async def get_operator_session(
    workspace: Literal["civic", "emergency"] | None = Query(default=None),
    fg_operator_session: str | None = Cookie(default=None, alias=OPERATOR_COOKIE_NAME),
):
    if not is_operator_auth_configured():
        return {"authenticated": False, "configured": False}
    payload = verify_operator_session_token(fg_operator_session)
    if not payload:
        return {"authenticated": False, "configured": True}
    role = str(payload.get("sub", "civic_operator"))
    if workspace == "civic" and role != "civic_operator":
        return {"authenticated": False, "configured": True, "role": role}
    if workspace == "emergency" and role != "emergency_operator":
        return {"authenticated": False, "configured": True, "role": role}
    return {
        "authenticated": True,
        "configured": True,
        "role": role,
        "expiresAt": datetime.fromtimestamp(int(payload["exp"]), tz=timezone.utc).isoformat(),
    }


@router.post("/auth/operator-logout")
async def logout_operator(request: Request, response: Response):
    sec = cookie_security_params(request)
    response.delete_cookie(
        key=OPERATOR_COOKIE_NAME,
        path="/",
        httponly=True,
        samesite=str(sec["samesite"]),
        secure=bool(sec["secure"]),
    )
    try:
        audit_store.record_entry(
            action="operator_logout",
            target_id="operator_session",
            operator_role="civic_operator",
            notes="Operator session cookie cleared.",
            strict_db=False,
        )
    except Exception:
        pass
    return {"authenticated": False}


@router.get("/medical-isolation", dependencies=[Depends(require_emergency_operator)])
async def get_medical_isolation(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None, ge=0.0, le=250.0, allow_inf_nan=False),
    rainfall_duration_hours: float | None = Query(default=None, ge=0.5, le=24.0, allow_inf_nan=False),
    tide_height_m: float | None = Query(default=None, ge=0.5, le=5.5, allow_inf_nan=False),
    drainage_efficiency_pct: float | None = Query(default=None, ge=20.0, le=100.0, allow_inf_nan=False),
    drain_intervention_boost_pct: float = Query(default=0.0, ge=0.0, le=50.0, allow_inf_nan=False),
    offline_mode: bool = Query(default=False),
    include_simulated: bool = Query(default=False),
):
    cache_key = None
    if not include_simulated:
        cache_key = (
            round(rainfall_mm_hr, 1) if rainfall_mm_hr is not None else None,
            round(rainfall_duration_hours, 1) if rainfall_duration_hours is not None else None,
            round(tide_height_m, 2) if tide_height_m is not None else None,
            round(drainage_efficiency_pct, 1) if drainage_efficiency_pct is not None else None,
            round(drain_intervention_boost_pct, 1),
            offline_mode,
        )
        cached = _ISOLATION_CACHE.get(cache_key)
        if cached is not None:
            return cached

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
    incidents = incident_store.list_public_incidents()
    sensors = sensor_store.list_active_sensors() if include_simulated else []
    hydro_map = await run_in_threadpool(
        evaluate_graph_hydrology, g, telemetry, reports, sensors=sensors, incidents=incidents
    )

    res = await run_in_threadpool(
        compute_medical_isolation,
        g, hydro_map, hospitals, hotspots, telemetry, reports, sensors=sensors, allow_simulated=include_simulated
    )
    if cache_key is not None:
        _ISOLATION_CACHE[cache_key] = res
    return res


@router.get("/civic-playbook", dependencies=[Depends(require_civic_operator)])
async def get_civic_playbook(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None, ge=0.0, le=250.0, allow_inf_nan=False),
    rainfall_duration_hours: float | None = Query(default=None, ge=0.5, le=24.0, allow_inf_nan=False),
    tide_height_m: float | None = Query(default=None, ge=0.5, le=5.5, allow_inf_nan=False),
    drainage_efficiency_pct: float | None = Query(default=None, ge=20.0, le=100.0, allow_inf_nan=False),
    drain_intervention_boost_pct: float = Query(default=0.0, ge=0.0, le=50.0, allow_inf_nan=False),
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


@router.get("/audit-log", dependencies=[Depends(require_civic_operator)])
async def get_audit_log(limit: int = Query(default=60, ge=1, le=200)):
    supa_configured = bool(
        settings.supabase_url.strip()
        and settings.supabase_service_role_key.strip()
        and report_store._client is not None
        and audit_store._client is not None
        and incident_store._client is not None
        and sensor_store._client is not None
        and memory_store._client is not None
    )
    try:
        entries = audit_store.list_entries(limit=limit)
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {
        "entries": entries,
        "securitySummary": {
            "appEnv": settings.app_env,
            "operatorAuthConfigured": is_operator_auth_configured(),
            "expectedWorkers": settings.expected_workers,
            "reportRateLimitPerMin": settings.report_rate_limit_per_min,
            "persistence": persistence_health.snapshot(supabase_configured=supa_configured),
        },
    }


@router.post("/audit-log/assessment", dependencies=[Depends(require_civic_operator)])
async def record_playbook_assessment(body: AssessmentLogBody):
    try:
        entry = audit_store.record_entry(
            action=f"playbook_{body.decision.strip()[:30]}",
            target_id=body.actionId.strip()[:120],
            operator_role="civic_operator",
            notes=f"Ward {body.ward} ({body.targetLocation}): {body.notes or 'Operator assessment recorded'}",
        )
    except DatabasePersistenceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"entry": entry}
