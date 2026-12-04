from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.services.hydrology import evaluate_graph_hydrology
from app.services.incidents import incident_store
from app.services.routing import compute_vehicle_safe_and_standard_routes
from app.services.security import require_citizen_or_operator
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
    rainfallMmHr: float | None = Field(default=None, ge=0.0, le=250.0)
    rainfallDurationHours: float | None = Field(default=None, ge=0.5, le=24.0)
    tideHeightM: float | None = Field(default=None, ge=0.5, le=5.5)
    drainageEfficiencyPct: float | None = Field(default=None, ge=20.0, le=100.0)
    drainInterventionBoostPct: float = Field(default=0.0, ge=0.0, le=50.0)
    offlineMode: bool = False
    allowSimulated: bool = False


@router.post("/route", dependencies=[Depends(require_citizen_or_operator)])
async def calculate_safe_route(request: Request, body: RouteRequestBody):
    g = request.app.state.road_graph
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=body.rainfallMmHr,
        rainfall_duration_hours=body.rainfallDurationHours,
        tide_height_m=body.tideHeightM,
        drainage_efficiency_pct=body.drainageEfficiencyPct,
        drain_intervention_boost_pct=body.drainInterventionBoostPct,
        offline_mode=body.offlineMode,
    )
    reports = report_store.list_active_reports(include_operator_details=False)
    incidents = incident_store.list_public_incidents()
    sensors = sensor_store.list_active_sensors() if body.allowSimulated else []
    hydro_map = evaluate_graph_hydrology(g, telemetry, reports, sensors=sensors, incidents=incidents)

    result = compute_vehicle_safe_and_standard_routes(
        g,
        hydro_map,
        origin_lat=body.originLat,
        origin_lng=body.originLng,
        dest_lat=body.destLat,
        dest_lng=body.destLng,
        vehicle_type=body.vehicleType,
        allow_simulated=body.allowSimulated or bool(telemetry.get("provenance", {}).get("isSimulated", False)),
    )
    result["telemetry"] = telemetry
    return result
