from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.routers.rail import compute_suburban_rail_route, get_rail_status_snapshot
from app.routers.traffic import get_traffic_incidents_snapshot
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
    safe_r = result.get("safeRoute") or result.get("standardRoute") or {}
    max_r = float(safe_r.get("maxRiskScore") or 0.0)
    result["routeExplanation"] = {
        "avoidedCorridors": int(result.get("excludedBlockedCount") or 0),
        "tomtomDelayMinutes": 0,
        "maxEstimatedDepthCm": round((max_r / 100.0) * 55.0, 1),
        "modelMethod": "Flood-weighted Dijkstra over 1,183-node Mumbai road graph (elevation, HAND, rainfall, tide, verified closures).",
    }
    result["telemetry"] = telemetry
    return result


class MultimodalRouteRequestBody(BaseModel):
    originLat: float
    originLng: float
    destLat: float
    destLng: float
    originName: str | None = None
    destName: str | None = None
    vehicleType: str = "sedan"
    offlineMode: bool = False
    allowSimulated: bool = False


@router.post("/routing/multimodal")
async def compare_multimodal_route(request: Request, body: MultimodalRouteRequestBody):
    g = request.app.state.road_graph
    hotspots = request.app.state.hotspots
    telemetry = await resolve_telemetry(offline_mode=body.offlineMode)
    reports = report_store.list_active_reports(include_operator_details=False)
    incidents = incident_store.list_public_incidents()
    sensors = sensor_store.list_active_sensors() if body.allowSimulated else []
    hydro_map = evaluate_graph_hydrology(g, telemetry, reports, sensors=sensors, incidents=incidents)

    road_res = compute_vehicle_safe_and_standard_routes(
        g,
        hydro_map,
        origin_lat=body.originLat,
        origin_lng=body.originLng,
        dest_lat=body.destLat,
        dest_lng=body.destLng,
        vehicle_type=body.vehicleType,
        allow_simulated=body.allowSimulated,
    )
    best_road = road_res.get("safeRoute") or road_res.get("standardRoute") or {}
    traffic_snap = await get_traffic_incidents_snapshot()
    rail_snap = await get_rail_status_snapshot()

    road_dist_km = round(float(best_road.get("distanceKm") or 0.0), 2)
    road_eta_min = max(5, round(float(best_road.get("durationMin") or 25.0)))
    max_risk = float(best_road.get("maxRiskScore") or 30.0)
    avg_risk = float(best_road.get("avgRiskScore") or 20.0)
    max_depth_cm = round(max(0.0, (max_risk / 100.0) * 55.0), 1)
    active_traffic_delays = int(traffic_snap.get("incidentCount") or 0)
    road_safety = max(10, min(98, round(100.0 - avg_risk * 0.75 - min(18, active_traffic_delays * 0.2))))

    road_option = {
        "etaMin": road_eta_min,
        "distanceKm": road_dist_km,
        "maxDepthCm": max_depth_cm,
        "activeTrafficDelays": active_traffic_delays,
        "trafficLive": bool(traffic_snap.get("live", False)),
        "safetyScore": road_safety,
        "safeRouteFound": bool(road_res.get("safeRouteFound", False)),
    }

    rail_option = compute_suburban_rail_route(
        body.originLat,
        body.originLng,
        body.destLat,
        body.destLng,
        hotspots,
        rail_snap,
    )

    if rail_option["safetyScore"] >= road_option["safetyScore"] + 5 or (
        max_depth_cm >= 25.0 and rail_option["delayMinutes"] < 20
    ):
        recommended_mode = "RAIL"
        reason = (
            f"Suburban rail avoids {max_depth_cm:.0f} cm estimated road waterlogging "
            f"and {active_traffic_delays} Mumbai traffic incidents."
        )
    elif road_option["etaMin"] + 8 < rail_option["totalEtaMin"] and road_option["safetyScore"] >= 65:
        recommended_mode = "ROAD"
        reason = (
            f"Road route is {rail_option['totalEtaMin'] - road_option['etaMin']} min faster "
            f"with low corridor flood exposure."
        )
    else:
        recommended_mode = "RAIL" if rail_option["safetyScore"] >= road_option["safetyScore"] else "ROAD"
        reason = (
            "Local train offers higher corridor reliability during monsoon conditions."
            if recommended_mode == "RAIL"
            else "Road corridor is clear with minimal suburban rail time advantage."
        )

    return {
        "roadOption": road_option,
        "railOption": rail_option,
        "recommendedMode": recommended_mode,
        "recommendationReason": reason,
    }
