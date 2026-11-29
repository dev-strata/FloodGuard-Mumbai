from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from app.services.hydrology import evaluate_graph_hydrology
from app.services.routing import compute_vehicle_safe_and_standard_routes
from app.services.sensors import sensor_store
from app.services.supabase_db import report_store
from app.services.weather_tide import resolve_telemetry

router = APIRouter(prefix="/api", tags=["routing"])


class RouteRequestBody(BaseModel):
    originLat: float
    originLng: float
    destLat: float
    destLng: float
    vehicleType: str = "sedan"
    rainfallMmHr: float | None = None
    tideHeightM: float | None = None
    drainageEfficiencyPct: float | None = None
    offlineMode: bool = False


@router.post("/route")
async def calculate_safe_route(request: Request, body: RouteRequestBody):
    g = request.app.state.road_graph
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=body.rainfallMmHr,
        tide_height_m=body.tideHeightM,
        drainage_efficiency_pct=body.drainageEfficiencyPct,
        offline_mode=body.offlineMode,
    )
    reports = report_store.list_active_reports()
    sensors = sensor_store.list_active_sensors()
    hydro_map = evaluate_graph_hydrology(g, telemetry, reports, sensors=sensors)

    result = compute_vehicle_safe_and_standard_routes(
        g,
        hydro_map,
        origin_lat=body.originLat,
        origin_lng=body.originLng,
        dest_lat=body.destLat,
        dest_lng=body.destLng,
        vehicle_type=body.vehicleType,
    )
    result["telemetry"] = telemetry
    return result
