from __future__ import annotations

import json
from fastapi import APIRouter, Query, Request

from app.config import VEHICLE_THRESHOLDS
from app.services.hydrology import (
    compute_segment_hydrology,
    evaluate_graph_hydrology,
    haversine_m,
    match_citizen_override,
)
from app.services.supabase_db import report_store
from app.services.weather_tide import resolve_telemetry

router = APIRouter(prefix="/api", tags=["risk"])


@router.get("/telemetry")
async def get_telemetry(
    rainfall_mm_hr: float | None = Query(default=None),
    tide_height_m: float | None = Query(default=None),
    drainage_efficiency_pct: float | None = Query(default=None),
    offline_mode: bool = Query(default=False),
):
    return await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        offline_mode=offline_mode,
    )


@router.get("/risk-grid")
async def get_risk_grid(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None),
    tide_height_m: float | None = Query(default=None),
    drainage_efficiency_pct: float | None = Query(default=None),
    offline_mode: bool = Query(default=False),
):
    g = request.app.state.road_graph
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        offline_mode=offline_mode,
    )
    reports = report_store.list_active_reports()
    hydro_map = evaluate_graph_hydrology(g, telemetry, reports)

    features = []
    counts = {"safe": 0, "caution": 0, "deep": 0, "critical": 0}
    tidal_lock_corridors = 0
    recovery_sum = 0
    seen_undirected: set[tuple[str, str]] = set()

    for u, v, data in g.edges(data=True):
        pair = (min(u, v), max(u, v))
        if pair in seen_undirected:
            continue
        seen_undirected.add(pair)

        hydro = hydro_map[(u, v)]
        sev = hydro["severity"]
        counts[sev] += 1
        if hydro["tidal_lock_penalty"] >= 10.0:
            tidal_lock_corridors += 1
        recovery_sum += int(hydro["drainage_recovery_mins"])

        coords = json.loads(data.get("coords_json", "[]"))
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": coords},
                "properties": {
                    "edgeId": data.get("edge_id", f"{u}__{v}"),
                    "name": data.get("name", "Mumbai Arterial"),
                    "highway": data.get("highway", "primary"),
                    "ward": data.get("ward", "Mumbai"),
                    "elevationM": float(data.get("elevation_m", 4.0)),
                    "twi": float(data.get("twi", 7.0)),
                    "depthCm": float(hydro["depth_cm"]),
                    "severity": sev,
                    "drainageRecoveryMins": int(hydro["drainage_recovery_mins"]),
                    "tidalLockPenalty": float(hydro["tidal_lock_penalty"]),
                    "citizenOverrideActive": bool(hydro["citizen_override_active"]),
                    "lengthM": float(data.get("length_m", 400.0)),
                },
            }
        )

    total = len(features)
    return {
        "type": "FeatureCollection",
        "telemetry": telemetry,
        "summary": {
            "totalSegments": total,
            "safeCount": counts["safe"],
            "cautionCount": counts["caution"],
            "deepCount": counts["deep"],
            "criticalCount": counts["critical"],
            "tidalLockCorridors": tidal_lock_corridors,
            "avgRecoveryMins": int(round(recovery_sum / max(1, total))),
        },
        "features": features,
    }


@router.get("/hotspots")
async def get_hotspots(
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

    out = []
    for spot in hotspots:
        s_lat, s_lng = float(spot["lat"]), float(spot["lng"])
        override_cm = match_citizen_override(s_lat, s_lng, reports, radius_m=550.0)
        nearby_reports = sum(
            1 for r in reports if haversine_m(s_lat, s_lng, float(r["lat"]), float(r["lng"])) <= 650.0
        )
        hydro = compute_segment_hydrology(
            elevation_m=float(spot["elevation_m"]),
            twi=float(spot["twi"]),
            basin_factor=float(spot.get("basin_depth_factor", 1.25)),
            is_elevated=False,
            rainfall_mm_hr=float(telemetry["rainfallMmHr"]),
            tide_height_m=float(telemetry["tideHeightM"]),
            drainage_efficiency_pct=float(telemetry["drainageEfficiencyPct"]),
            citizen_override_cm=override_cm,
        )
        out.append(
            {
                "id": spot["id"],
                "name": spot["name"],
                "ward": spot["ward"],
                "lat": s_lat,
                "lng": s_lng,
                "elevationM": float(spot["elevation_m"]),
                "twi": float(spot["twi"]),
                "pumpingStation": spot["pumping_station"],
                "depthCm": float(hydro["depth_cm"]),
                "severity": hydro["severity"],
                "tidalLockActive": float(hydro["tidal_lock_penalty"]) >= 10.0,
                "drainageRecoveryMins": int(hydro["drainage_recovery_mins"]),
                "citizenReportsCount": nearby_reports,
                "recommendedAction": spot["recommended_action"],
            }
        )

    out.sort(key=lambda x: x["depthCm"], reverse=True)
    return {"telemetry": telemetry, "hotspots": out}


@router.get("/explain")
async def explain_location(
    request: Request,
    lat: float = Query(...),
    lng: float = Query(...),
    rainfall_mm_hr: float | None = Query(default=None),
    tide_height_m: float | None = Query(default=None),
    drainage_efficiency_pct: float | None = Query(default=None),
    offline_mode: bool = Query(default=False),
):
    g = request.app.state.road_graph
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        offline_mode=offline_mode,
    )
    reports = report_store.list_active_reports()

    # Find nearest edge to clicked map coordinate
    best_edge = None
    best_dist = float("inf")
    best_mid = (lat, lng)
    for u, v, data in g.edges(data=True):
        u_n, v_n = g.nodes[u], g.nodes[v]
        mlat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mlng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        d = haversine_m(lat, lng, mlat, mlng)
        if d < best_dist:
            best_dist = d
            best_edge = data
            best_mid = (mlat, mlng)

    elev = float(best_edge.get("elevation_m", 4.0)) if best_edge else 4.0
    twi = float(best_edge.get("twi", 7.5)) if best_edge else 7.5
    basin = float(best_edge.get("basin_factor", 1.0)) if best_edge else 1.0
    is_elev = bool(int(best_edge.get("is_elevated", 0))) if best_edge else False
    target_name = str(best_edge.get("name", "Mumbai Corridor")) if best_edge else "Mumbai Corridor"
    ward = str(best_edge.get("ward", "Mumbai")) if best_edge else "Mumbai"

    override_cm = match_citizen_override(best_mid[0], best_mid[1], reports, radius_m=550.0)
    hydro = compute_segment_hydrology(
        elevation_m=elev,
        twi=twi,
        basin_factor=basin,
        is_elevated=is_elev,
        rainfall_mm_hr=float(telemetry["rainfallMmHr"]),
        tide_height_m=float(telemetry["tideHeightM"]),
        drainage_efficiency_pct=float(telemetry["drainageEfficiencyPct"]),
        citizen_override_cm=override_cm,
    )

    depth = float(hydro["depth_cm"])
    max_vehicle = "Heavy Rescue Only"
    for v_key in ["pedestrian", "two_wheeler", "sedan", "ambulance", "suv", "fire_truck"]:
        if depth <= VEHICLE_THRESHOLDS[v_key]["max_safe_cm"]:
            max_vehicle = VEHICLE_THRESHOLDS[v_key]["label"]
            break

    total_contrib = max(
        1.0,
        float(hydro["rainfall_contribution_cm"])
        + float(hydro["twi_contribution_cm"])
        + float(hydro["tidal_lock_penalty"]),
    )

    factors = [
        {
            "label": "Rainfall Intensity",
            "value": f"{telemetry['rainfallMmHr']} mm/hr",
            "impactPct": int(round((float(hydro["rainfall_contribution_cm"]) / total_contrib) * 100)),
            "description": "Cloudburst runoff rate vs local stormwater carrying capacity.",
        },
        {
            "label": "Basin Topography (TWI)",
            "value": f"TWI {twi:.1f} • {elev:.1f}m MSL",
            "impactPct": int(round((float(hydro["twi_contribution_cm"]) / total_contrib) * 100)),
            "description": "Low-lying depression funneling surrounding surface runoff." if not is_elev else "Elevated flyover/bridge deck sheds surface water.",
        },
        {
            "label": "Arabian Sea Tidal Lock",
            "value": f"{telemetry['tideHeightM']:.2f}m Tide (+{hydro['tidal_lock_penalty']} cm)",
            "impactPct": int(round((float(hydro["tidal_lock_penalty"]) / total_contrib) * 100)),
            "description": (
                "High tide ≥4.2m back-pressures coastal outfalls, slowing gravity drainage."
                if hydro["tidal_lock_penalty"] > 0
                else "Outfalls discharging freely below 4.2m tidal threshold."
            ),
        },
    ]
    if hydro["citizen_override_active"] and override_cm is not None:
        factors.append(
            {
                "label": "Live Citizen Verification",
                "value": f"{override_cm:.0f} cm field report",
                "impactPct": 35,
                "description": "Verified crowd report within 550m actively overrides baseline hydrology.",
            }
        )

    summary_text = (
        f"{target_name} shows {depth:.0f} cm water accumulation ({hydro['severity'].upper()}). "
        + (
            f"Tidal lock at {telemetry['tideHeightM']:.2f}m extends drainage recovery to ~{hydro['drainage_recovery_mins']} mins."
            if hydro["tidal_lock_penalty"] > 0
            else f"Estimated drainage clearance in ~{hydro['drainage_recovery_mins']} mins."
        )
    )

    return {
        "targetName": target_name,
        "ward": ward,
        "lat": round(best_mid[0], 6),
        "lng": round(best_mid[1], 6),
        "depthCm": depth,
        "severity": hydro["severity"],
        "tidalLockActive": hydro["tidal_lock_penalty"] >= 10.0,
        "drainageRecoveryMins": hydro["drainage_recovery_mins"],
        "maxSafeVehicle": max_vehicle,
        "summaryText": summary_text,
        "factors": factors,
        "telemetry": telemetry,
    }
