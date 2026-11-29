from __future__ import annotations

from fastapi import APIRouter, Query, Request

from app.services.emergency import compute_civic_playbook, compute_medical_isolation
from app.services.hydrology import evaluate_graph_hydrology
from app.services.supabase_db import report_store
from app.services.weather_tide import resolve_telemetry

router = APIRouter(prefix="/api", tags=["emergency"])


@router.get("/medical-isolation")
async def get_medical_isolation(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None),
    tide_height_m: float | None = Query(default=None),
    drainage_efficiency_pct: float | None = Query(default=None),
    offline_mode: bool = Query(default=False),
):
    g = request.app.state.road_graph
    hospitals = request.app.state.hospitals
    hotspots = request.app.state.hotspots

    telemetry = await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        offline_mode=offline_mode,
    )
    reports = report_store.list_active_reports()
    hydro_map = evaluate_graph_hydrology(g, telemetry, reports)

    return compute_medical_isolation(g, hydro_map, hospitals, hotspots, telemetry, reports)


@router.get("/civic-playbook")
async def get_civic_playbook(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None),
    tide_height_m: float | None = Query(default=None),
    drainage_efficiency_pct: float | None = Query(default=None),
    offline_mode: bool = Query(default=False),
):
    hotspots = request.app.state.hotspots
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        offline_mode=offline_mode,
    )
    reports = report_store.list_active_reports()
    return compute_civic_playbook(hotspots, telemetry, reports)
