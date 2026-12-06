from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import networkx as nx
from cachetools import TTLCache
from fastapi import APIRouter, Depends, Query, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field

from app.config import VEHICLE_THRESHOLDS, settings
from app.services.security import require_citizen_or_operator, require_civic_operator
from app.services.hydrology import (
    FORECAST_HORIZON,
    MODEL_VERSION,
    compute_segment_risk,
    evaluate_graph_hydrology,
)
from app.services.incidents import incident_store
from app.services.routing import find_nearest_edge
from app.services.sensors import sensor_store
from app.services.supabase_db import report_store
from app.services.verification import resolve_corridor_evidence
from app.services.weather_tide import resolve_telemetry

router = APIRouter(prefix="/api", tags=["risk"])

_GRAPH_CACHE: TTLCache[tuple, dict[str, Any]] = TTLCache(maxsize=64, ttl=300)
_CROSSING_ALT_CACHE: dict[int, dict[str, tuple[str, str, float, float, dict, float] | None]] = {}


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    import math
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _get_memoized_crossing_alts(
    g: nx.DiGraph | nx.MultiDiGraph,
    hotspot_by_id: dict[str, dict],
    target_ids: tuple[str, ...],
) -> dict[str, tuple[str, str, float, float, dict, float] | None]:
    gid = id(g)
    cached = _CROSSING_ALT_CACHE.get(gid)
    if cached is not None:
        return cached

    elevated_edges: list[tuple[str, str, float, float, dict]] = []
    for u, v, data in g.edges(data=True):
        if str(data.get("structure_class", "surface")) != "bridge_deck":
            continue
        u_n, v_n = g.nodes[u], g.nodes[v]
        mid_lat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mid_lng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        elevated_edges.append(
            (str(data.get("edge_id", f"{u}__{v}")), str(data.get("name", "Elevated Connector")), mid_lat, mid_lng, data)
        )

    alt_map: dict[str, tuple[str, str, float, float, dict, float] | None] = {}
    for cid in target_ids:
        spot = hotspot_by_id.get(cid)
        if not spot:
            alt_map[cid] = None
            continue
        slat, slng = float(spot["lat"]), float(spot["lng"])
        best: tuple[str, str, float, float, dict, float] | None = None
        best_dist = 1201.0
        for edge_id, ename, elat, elng, edata in elevated_edges:
            d_m = _haversine_m(slat, slng, elat, elng)
            if d_m < best_dist:
                best_dist = d_m
                best = (edge_id, ename, elat, elng, edata, d_m)
        alt_map[cid] = best

    if len(_CROSSING_ALT_CACHE) > 8:
        _CROSSING_ALT_CACHE.clear()
    _CROSSING_ALT_CACHE[gid] = alt_map
    return alt_map


def _graph_cache_key(
    endpoint: str,
    rainfall_mm_hr: float | None,
    rainfall_duration_hours: float | None,
    tide_height_m: float | None,
    drainage_efficiency_pct: float | None,
    drain_intervention_boost_pct: float,
    offline_mode: bool,
) -> tuple:
    return (
        endpoint,
        round(rainfall_mm_hr, 1) if rainfall_mm_hr is not None else None,
        round(rainfall_duration_hours, 1) if rainfall_duration_hours is not None else None,
        round(tide_height_m, 2) if tide_height_m is not None else None,
        round(drainage_efficiency_pct, 1) if drainage_efficiency_pct is not None else None,
        round(drain_intervention_boost_pct, 1),
        offline_mode,
    )


@router.get("/telemetry")
async def get_telemetry(
    rainfall_mm_hr: float | None = Query(default=None, ge=0.0, le=250.0, allow_inf_nan=False),
    rainfall_duration_hours: float | None = Query(default=None, ge=0.5, le=24.0, allow_inf_nan=False),
    tide_height_m: float | None = Query(default=None, ge=0.5, le=5.5, allow_inf_nan=False),
    drainage_efficiency_pct: float | None = Query(default=None, ge=20.0, le=100.0, allow_inf_nan=False),
    drain_intervention_boost_pct: float = Query(default=0.0, ge=0.0, le=50.0, allow_inf_nan=False),
    offline_mode: bool = Query(default=False),
):
    return await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        rainfall_duration_hours=rainfall_duration_hours,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        drain_intervention_boost_pct=drain_intervention_boost_pct,
        offline_mode=offline_mode,
    )


@router.get("/geospatial-manifest")
async def get_geospatial_manifest():
    manifest_path = Path(settings.data_dir) / "geospatial_manifest.json"
    if manifest_path.exists():
        return json.loads(manifest_path.read_text(encoding="utf-8"))
    return {"datasets": [], "note": "Run scripts/enrich_mumbai_features.py to generate manifest."}


def _iter_edges(g: nx.DiGraph | nx.MultiDiGraph):
    if isinstance(g, nx.MultiDiGraph):
        for u, v, k, data in g.edges(keys=True, data=True):
            yield u, v, k, data, (u, v, k)
    else:
        for u, v, data in g.edges(data=True):
            yield u, v, 0, data, (u, v)


@router.get("/risk-grid")
async def get_risk_grid(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None, ge=0.0, le=250.0, allow_inf_nan=False),
    rainfall_duration_hours: float | None = Query(default=None, ge=0.5, le=24.0, allow_inf_nan=False),
    tide_height_m: float | None = Query(default=None, ge=0.5, le=5.5, allow_inf_nan=False),
    drainage_efficiency_pct: float | None = Query(default=None, ge=20.0, le=100.0, allow_inf_nan=False),
    drain_intervention_boost_pct: float = Query(default=0.0, ge=0.0, le=50.0, allow_inf_nan=False),
    offline_mode: bool = Query(default=False),
    include_simulated: bool = Query(default=False),
):
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        rainfall_duration_hours=rainfall_duration_hours,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        drain_intervention_boost_pct=drain_intervention_boost_pct,
        offline_mode=offline_mode,
    )
    cache_key = None
    if not include_simulated:
        cache_key = _graph_cache_key(
            "risk_grid",
            rainfall_mm_hr,
            rainfall_duration_hours,
            tide_height_m,
            drainage_efficiency_pct,
            drain_intervention_boost_pct,
            offline_mode,
        ) + (
            telemetry.get("provenance", {}).get("status"),
            telemetry.get("updatedAt"),
            telemetry.get("rainfallAvailable"),
            telemetry.get("marineAvailable"),
            telemetry.get("rainfall1hMm"),
            telemetry.get("tideHeightM"),
        )
        cached = _GRAPH_CACHE.get(cache_key)
        if cached is not None:
            return cached

    g = request.app.state.road_graph
    reports = report_store.list_active_reports(include_operator_details=False)
    incidents = incident_store.list_public_incidents()
    sensors = sensor_store.list_active_sensors() if include_simulated else []
    hydro_map = await run_in_threadpool(
        evaluate_graph_hydrology, g, telemetry, reports, sensors=sensors, incidents=incidents
    )

    features = []
    counts = {"safe": 0, "caution": 0, "deep": 0, "critical": 0}
    tidal_lock_corridors = 0
    risk_sum = 0.0
    uncertain_drainage = 0
    predicted_only = 0
    observed_corroborated = 0
    hard_blocked_count = 0
    seen_edges: set[tuple[str, str, str]] = set()

    for u, v, _k, data, hkey in _iter_edges(g):
        s_class = str(data.get("structure_class", "bridge_deck" if int(data.get("is_elevated", 0)) == 1 else "surface"))
        # Preserve structurally distinct parallel edges (e.g. bridge vs surface) while deduping symmetric undirected pairs
        pair_key = (min(u, v), max(u, v), s_class)
        if pair_key in seen_edges:
            continue
        seen_edges.add(pair_key)

        hydro = hydro_map[hkey]
        sev = hydro["severity"]
        counts[sev] += 1
        if hydro["tidal_context_pts"] >= 5.0:
            tidal_lock_corridors += 1
        if not hydro["drainage_capacity_known"]:
            uncertain_drainage += 1
        ev_status = str(hydro.get("evidence_status", "predicted_risk"))
        if ev_status == "predicted_risk":
            predicted_only += 1
        else:
            observed_corroborated += 1
        if hydro.get("is_hard_blocked"):
            hard_blocked_count += 1
        risk_sum += float(hydro["risk_score"])

        coords = json.loads(data.get("coords_json", "[]"))
        edge_id = str(data.get("edge_id", f"{u}__{v}"))
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": coords},
                "properties": {
                    "edgeId": edge_id,
                    "name": data.get("name", "Mumbai Arterial"),
                    "highway": data.get("highway", "primary"),
                    "structureClass": hydro["structure_class"],
                    "ward": data.get("ward", "Mumbai"),
                    "elevationM": float(data.get("elevation_m", 4.0)),
                    "handProxyM": float(hydro["hand_proxy_m"]),
                    "slopePct": float(hydro["slope_pct"]),
                    "imperviousnessProxyPct": float(hydro["imperviousness_proxy_pct"]),
                    "drainageCapacityKnown": bool(hydro["drainage_capacity_known"]),
                    "nearMappedPumpingStation": bool(hydro["near_mapped_pumping_station"]),
                    "riskScore": float(hydro["risk_score"]),
                    "riskCategory": hydro["risk_category"],
                    "dataQualityLevel": hydro["data_quality_level"],
                    "confidence": hydro["confidence"],
                    "missingInputs": hydro["missing_inputs"],
                    "modelVersion": hydro["model_version"],
                    "predictionTime": hydro["prediction_time"],
                    "forecastHorizon": hydro["forecast_horizon"],
                    "dataFreshness": hydro["data_freshness"],
                    "evidenceStatus": ev_status,
                    "isSimulatedCorrelation": bool(hydro.get("is_simulated_correlation", False)),
                    "simulatedClassification": hydro.get("simulated_classification"),
                    "citizenReportedDepthCm": hydro.get("citizen_reported_depth_cm"),
                    "severity": sev,
                    "tidalLockPenalty": float(hydro["tidal_lock_penalty"]),
                    "citizenOverrideActive": bool(hydro["citizen_override_active"]),
                    "isHardBlocked": bool(hydro.get("is_hard_blocked", False)),
                    "blockReasons": list(hydro.get("block_reasons", [])),
                    "lengthM": float(data.get("length_m", 400.0)),
                },
            }
        )

    total = len(features)
    out_payload = {
        "type": "FeatureCollection",
        "modelVersion": MODEL_VERSION,
        "telemetry": telemetry,
        "summary": {
            "totalSegments": total,
            "safeCount": counts["safe"],
            "cautionCount": counts["caution"],
            "deepCount": counts["deep"],
            "criticalCount": counts["critical"],
            "tidalLockCorridors": tidal_lock_corridors,
            "avgRiskScore": round(risk_sum / max(1, total), 1),
            "uncertainDrainageSegments": uncertain_drainage,
            "predictedOnlySegments": predicted_only,
            "observedOrCorroboratedSegments": observed_corroborated,
            "hardBlockedSegments": hard_blocked_count,
        },
        "features": features,
    }
    if cache_key is not None:
        _GRAPH_CACHE[cache_key] = out_payload
    return out_payload


@router.get("/hotspots")
async def get_hotspots(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None, ge=0.0, le=250.0, allow_inf_nan=False),
    rainfall_duration_hours: float | None = Query(default=None, ge=0.5, le=24.0, allow_inf_nan=False),
    tide_height_m: float | None = Query(default=None, ge=0.5, le=5.5, allow_inf_nan=False),
    drainage_efficiency_pct: float | None = Query(default=None, ge=20.0, le=100.0, allow_inf_nan=False),
    drain_intervention_boost_pct: float = Query(default=0.0, ge=0.0, le=50.0, allow_inf_nan=False),
    offline_mode: bool = Query(default=False),
    include_simulated: bool = Query(default=False),
):
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        rainfall_duration_hours=rainfall_duration_hours,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        drain_intervention_boost_pct=drain_intervention_boost_pct,
        offline_mode=offline_mode,
    )
    cache_key = None
    if not include_simulated:
        cache_key = _graph_cache_key(
            "hotspots",
            rainfall_mm_hr,
            rainfall_duration_hours,
            tide_height_m,
            drainage_efficiency_pct,
            drain_intervention_boost_pct,
            offline_mode,
        ) + (
            telemetry.get("provenance", {}).get("status"),
            telemetry.get("updatedAt"),
            telemetry.get("rainfallAvailable"),
            telemetry.get("marineAvailable"),
            telemetry.get("rainfall1hMm"),
            telemetry.get("tideHeightM"),
        )
        cached = _GRAPH_CACHE.get(cache_key)
        if cached is not None:
            return cached

    hotspots = request.app.state.hotspots
    reports = report_store.list_active_reports(include_operator_details=False)
    sensors = sensor_store.list_active_sensors() if include_simulated else []
    prov = telemetry.get("provenance", {})

    out = []
    for spot in hotspots:
        s_lat, s_lng = float(spot["lat"]), float(spot["lng"])
        ev = resolve_corridor_evidence(s_lat, s_lng, reports, sensors, radius_m=550.0)
        rain_avail = bool(telemetry.get("rainfallAvailable", telemetry.get("rainfallMmHr") is not None))
        hydro = compute_segment_risk(
            elevation_m=float(spot.get("dem_elevation_m", spot["elevation_m"])),
            slope_pct=0.45,
            hand_proxy_m=float(spot.get("hand_proxy_m", spot.get("hand_m", 1.2))),
            dist_to_drainage_m=float(spot.get("dist_to_drainage_m", 800.0)),
            imperviousness_proxy_pct=float(spot.get("imperviousness_proxy_pct", spot.get("impervious_pct", 86.0))),
            is_coastal_ward=bool(spot.get("is_coastal_ward", True)),
            drainage_capacity_known=False,
            near_mapped_pumping_station=True,
            basin_factor=float(spot.get("basin_depth_factor", 1.25)),
            structure_class="underpass" if "subway" in spot["name"].lower() else "surface",
            rainfall_1h_mm=float(telemetry["rainfall1hMm"]) if rain_avail and telemetry.get("rainfall1hMm") is not None else (float(telemetry["rainfallMmHr"]) if rain_avail and telemetry.get("rainfallMmHr") is not None else None),
            rainfall_6h_mm=float(telemetry["rainfall6hMm"]) if rain_avail and telemetry.get("rainfall6hMm") is not None else None,
            rainfall_24h_mm=float(telemetry["rainfall24hMm"]) if rain_avail and telemetry.get("rainfall24hMm") is not None else None,
            forecast_next_6h_mm=float(telemetry["forecastNext6hMm"]) if rain_avail and telemetry.get("forecastNext6hMm") is not None else None,
            tide_height_m=float(telemetry["tideHeightM"]) if telemetry.get("tideHeightM") is not None else None,
            rainfall_available=rain_avail,
            marine_available=bool(telemetry.get("marineAvailable", telemetry.get("tideHeightM") is not None)),
            drainage_efficiency_pct=float(telemetry.get("drainageEfficiencyPct") or 85.0),
            data_freshness=str(prov.get("weatherStatus") or prov.get("status", "live")),
            is_weather_fallback=bool(prov.get("isFallback", False)),
            citizen_reported_depth_cm=ev["citizen_reported_depth_cm"],
            citizen_report_evidence_status=ev["evidence_status"],
        )
        if ev.get("is_simulated_correlation") and sensors:
            est_depth_cm = round(float(sensors[0].get("depthCm", 35.0)), 1)
            depth_source = "LIVE_IOT_SENSOR"
        elif ev.get("citizen_reported_depth_cm") is not None and ev.get("evidence_status") in ("corroborated", "verified"):
            est_depth_cm = round(float(ev["citizen_reported_depth_cm"]), 1)
            depth_source = "CROWD_CORROBORATED"
        elif rain_avail:
            est_depth_cm = round(max(0.0, (float(hydro["risk_score"]) / 100.0) * 52.0), 1)
            depth_source = "HYDROLOGICAL_ESTIMATE"
        else:
            est_depth_cm = round(max(2.0, float(spot.get("basin_depth_factor", 1.2)) * 6.5), 1)
            depth_source = "HISTORICAL_BASELINE"

        out.append(
            {
                "id": spot["id"],
                "name": spot["name"],
                "ward": spot["ward"],
                "lat": s_lat,
                "lng": s_lng,
                "estimatedDepthCm": est_depth_cm,
                "depthSource": depth_source,
                "formulaSummary": "Depth = IoT Sensor (if active) > Corroborated Citizen Report > Hydrological Ponding (Rainfall mm/hr + Tide m + Elevation/HAND + Drainage) > BMC Historical Baseline.",
                "elevationM": float(spot.get("dem_elevation_m", spot["elevation_m"])),
                "handProxyM": float(hydro["hand_proxy_m"]),
                "imperviousnessProxyPct": float(hydro["imperviousness_proxy_pct"]),
                "drainageCapacityKnown": bool(hydro["drainage_capacity_known"]),
                "nearMappedPumpingStation": bool(hydro["near_mapped_pumping_station"]),
                "pumpingStation": spot["pumping_station"],
                "riskScore": float(hydro["risk_score"]),
                "riskCategory": hydro["risk_category"],
                "dataQualityLevel": hydro["data_quality_level"],
                "confidence": hydro["confidence"],
                "missingInputs": hydro["missing_inputs"],
                "modelVersion": hydro["model_version"],
                "evidenceStatus": ev["evidence_status"],
                "isSimulatedCorrelation": bool(ev["is_simulated_correlation"]),
                "citizenReportedDepthCm": ev["citizen_reported_depth_cm"],
                "severity": hydro["severity"],
                "tidalLockActive": float(hydro["tidal_context_pts"]) >= 5.0,
                "citizenReportsCount": ev["active_reports_count"],
                "recommendedAction": spot["recommended_action"],
            }
        )

    out.sort(key=lambda x: x["riskScore"], reverse=True)
    prov_status = str(prov.get("status") or "unavailable").upper()
    data_provenance = [
        {"source": "Open-Meteo Rainfall & Tide", "status": "LIVE" if prov_status == "LIVE" else ("CACHED" if prov_status == "CACHED" else "BASELINE")},
        {"source": "TomTom Traffic v5", "status": "CACHED"},
        {"source": "RailCore Suburban Rail", "status": "CACHED"},
        {"source": "BMC Chronic Flood Archive", "status": "BASELINE"},
        {"source": "IoT Sensor Stream", "status": "LIVE" if (include_simulated and sensors) else "BASELINE"},
    ]
    out_payload = {
        "telemetry": telemetry,
        "hotspots": out,
        "dataProvenance": data_provenance,
        "formulaSummary": "Depth = IoT Sensor (if active) > Corroborated Citizen Report > Hydrological Ponding (Rainfall mm/hr + Tide m + Elevation/HAND + Drainage) > BMC Historical Baseline.",
    }
    if cache_key is not None:
        _GRAPH_CACHE[cache_key] = out_payload
    return out_payload


@router.get("/crossings")
async def get_east_west_crossings(
    request: Request,
    rainfall_mm_hr: float | None = Query(default=None, ge=0.0, le=250.0, allow_inf_nan=False),
    rainfall_duration_hours: float | None = Query(default=None, ge=0.5, le=24.0, allow_inf_nan=False),
    tide_height_m: float | None = Query(default=None, ge=0.5, le=5.5, allow_inf_nan=False),
    drainage_efficiency_pct: float | None = Query(default=None, ge=20.0, le=100.0, allow_inf_nan=False),
    drain_intervention_boost_pct: float = Query(default=0.0, ge=0.0, le=50.0, allow_inf_nan=False),
    offline_mode: bool = Query(default=False),
    include_simulated: bool = Query(default=True),
):
    """Graph-verified East-West crossing exposure comparison (subways/basins vs elevated bridge_deck edges)."""
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=rainfall_mm_hr,
        rainfall_duration_hours=rainfall_duration_hours,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        drain_intervention_boost_pct=drain_intervention_boost_pct,
        offline_mode=offline_mode,
    )
    cache_key = None
    if not include_simulated:
        cache_key = _graph_cache_key(
            "crossings",
            rainfall_mm_hr,
            rainfall_duration_hours,
            tide_height_m,
            drainage_efficiency_pct,
            drain_intervention_boost_pct,
            offline_mode,
        ) + (
            telemetry.get("provenance", {}).get("status"),
            telemetry.get("updatedAt"),
            telemetry.get("rainfallAvailable"),
            telemetry.get("marineAvailable"),
            telemetry.get("rainfall1hMm"),
            telemetry.get("tideHeightM"),
        )
        cached = _GRAPH_CACHE.get(cache_key)
        if cached is not None:
            return cached

    g = request.app.state.road_graph
    hotspots = request.app.state.hotspots
    reports = report_store.list_active_reports(include_operator_details=False)
    incidents = incident_store.list_public_incidents()
    sensors = sensor_store.list_active_sensors() if include_simulated else []

    target_ids = ("andheri_subway", "milan_subway", "khar_subway", "malad_subway", "hindmata")
    hotspot_by_id = {str(h.get("id")): h for h in hotspots}
    memo_alts = await run_in_threadpool(_get_memoized_crossing_alts, g, hotspot_by_id, target_ids)

    prov = telemetry.get("provenance", {})
    crossings_out: list[dict] = []
    for cid in target_ids:
        spot = hotspot_by_id.get(cid)
        if not spot:
            continue
        slat, slng = float(spot["lat"]), float(spot["lng"])
        rain_avail = bool(telemetry.get("rainfallAvailable", telemetry.get("rainfallMmHr") is not None))
        marine_avail = bool(telemetry.get("marineAvailable", telemetry.get("tideHeightM") is not None))
        r1h = float(telemetry["rainfall1hMm"]) if rain_avail and telemetry.get("rainfall1hMm") is not None else (float(telemetry["rainfallMmHr"]) if rain_avail and telemetry.get("rainfallMmHr") is not None else None)
        r6h = float(telemetry["rainfall6hMm"]) if rain_avail and telemetry.get("rainfall6hMm") is not None else None
        r24h = float(telemetry["rainfall24hMm"]) if rain_avail and telemetry.get("rainfall24hMm") is not None else None
        tide_m = float(telemetry["tideHeightM"]) if marine_avail and telemetry.get("tideHeightM") is not None else None
        drain_eff = float(telemetry.get("drainageEfficiencyPct") or 85.0)
        freshness = str(prov.get("weatherStatus") or prov.get("status", "live"))
        is_fb = bool(prov.get("isFallback", False))

        hydro = compute_segment_risk(
            elevation_m=float(spot.get("dem_elevation_m", spot["elevation_m"])),
            slope_pct=1.2,
            hand_proxy_m=float(spot.get("hand_proxy_m", 1.2)),
            dist_to_drainage_m=float(spot.get("dist_to_drainage_m", 800.0)),
            imperviousness_proxy_pct=float(spot.get("imperviousness_proxy_pct", 78.0)),
            is_coastal_ward=bool(spot.get("is_coastal_ward", False)),
            drainage_capacity_known=bool(spot.get("drainage_capacity_known", False)),
            near_mapped_pumping_station=bool(spot.get("near_mapped_pumping_station", False)),
            basin_factor=float(spot.get("basin_depth_factor", 1.25)),
            structure_class="underpass" if "subway" in cid else "surface",
            rainfall_1h_mm=r1h,
            rainfall_6h_mm=r6h,
            rainfall_24h_mm=r24h,
            tide_height_m=tide_m,
            rainfall_available=rain_avail,
            marine_available=marine_avail,
            drainage_efficiency_pct=drain_eff,
            data_freshness=freshness,
            is_weather_fallback=is_fb,
        )
        ev = resolve_corridor_evidence(slat, slng, reports, sensors, radius_m=550.0)

        best_alt = None
        alt_entry = memo_alts.get(cid)
        if alt_entry is not None:
            edge_id, ename, elat, elng, edata, d_m = alt_entry
            alt_hydro = compute_segment_risk(
                elevation_m=float(edata.get("elevation_m", 8.0)),
                slope_pct=float(edata.get("slope_pct", 1.5)),
                hand_proxy_m=float(edata.get("hand_proxy_m", 4.0)),
                dist_to_drainage_m=float(edata.get("dist_to_drainage_m", 500.0)),
                imperviousness_proxy_pct=float(edata.get("imperviousness_proxy_pct", 70.0)),
                is_coastal_ward=bool(int(edata.get("is_coastal_ward", 0))),
                drainage_capacity_known=bool(int(edata.get("drainage_capacity_known", 0))),
                near_mapped_pumping_station=bool(int(edata.get("near_mapped_pumping_station", 0))),
                basin_factor=float(edata.get("basin_factor", 1.0)),
                structure_class="bridge_deck",
                rainfall_1h_mm=r1h,
                rainfall_6h_mm=r6h,
                rainfall_24h_mm=r24h,
                tide_height_m=tide_m,
                rainfall_available=rain_avail,
                marine_available=marine_avail,
                drainage_efficiency_pct=drain_eff,
                data_freshness=freshness,
                is_weather_fallback=is_fb,
            )
            best_alt = {
                "edgeId": edge_id,
                "name": ename,
                "structureClass": "bridge_deck",
                "distanceM": round(d_m),
                "lat": round(elat, 5),
                "lng": round(elng, 5),
                "riskScore": float(alt_hydro["risk_score"]),
                "riskCategory": alt_hydro["risk_category"],
            }

        crossings_out.append(
            {
                "id": cid,
                "name": spot["name"],
                "ward": spot["ward"],
                "lat": slat,
                "lng": slng,
                "riskScore": float(hydro["risk_score"]),
                "riskCategory": hydro["risk_category"],
                "evidenceStatus": ev["evidence_status"],
                "dataFreshness": prov.get("status", "unavailable"),
                "alternativeAvailableInGraph": best_alt is not None,
                "alternativeConnector": best_alt,
                "alternativeNote": (
                    "Lower Estimated Exposure Candidate (Alternative Elevated Connector)"
                    if best_alt
                    else "Alternative connection unavailable in mapped graph."
                ),
            }
        )

    out_payload = {"telemetry": telemetry, "crossings": crossings_out}
    if cache_key is not None:
        _GRAPH_CACHE[cache_key] = out_payload
    return out_payload


@router.get("/explain", dependencies=[Depends(require_citizen_or_operator)])
async def explain_location(
    request: Request,
    lat: float = Query(..., ge=-90.0, le=90.0, allow_inf_nan=False),
    lng: float = Query(..., ge=-180.0, le=180.0, allow_inf_nan=False),
    edge_id: str | None = Query(default=None),
    rainfall_mm_hr: float | None = Query(default=None, ge=0.0, le=250.0, allow_inf_nan=False),
    rainfall_duration_hours: float | None = Query(default=None, ge=0.5, le=24.0, allow_inf_nan=False),
    tide_height_m: float | None = Query(default=None, ge=0.5, le=5.5, allow_inf_nan=False),
    drainage_efficiency_pct: float | None = Query(default=None, ge=20.0, le=100.0, allow_inf_nan=False),
    drain_intervention_boost_pct: float = Query(default=0.0, ge=0.0, le=50.0, allow_inf_nan=False),
    offline_mode: bool = Query(default=False),
    include_simulated: bool = Query(default=True),
):
    g = request.app.state.road_graph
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
    prov = telemetry.get("provenance", {})

    u, v, _k, best_edge, snap_dist_m = find_nearest_edge(g, lat, lng, edge_id=edge_id)
    if u and v and best_edge:
        u_n, v_n = g.nodes[u], g.nodes[v]
        best_mid = ((float(u_n["y"]) + float(v_n["y"])) / 2.0, (float(u_n["x"]) + float(v_n["x"])) / 2.0)
        resolved_edge_id = str(best_edge.get("edge_id", f"{u}__{v}"))
    else:
        best_mid = (lat, lng)
        resolved_edge_id = edge_id or "unknown"

    elev = float(best_edge.get("elevation_m", 4.0)) if best_edge else 4.0
    ground_elev = float(best_edge.get("ground_elevation_m", elev)) if best_edge else elev
    slope_pct = float(best_edge.get("slope_pct", 1.0)) if best_edge else 1.0
    hand_proxy_m = float(best_edge.get("hand_proxy_m", best_edge.get("hand_m", 2.5))) if best_edge else 2.5
    dist_drain = float(best_edge.get("dist_to_drainage_m", 1200.0)) if best_edge else 1200.0
    imp_proxy = float(best_edge.get("imperviousness_proxy_pct", best_edge.get("impervious_pct", 82.0))) if best_edge else 82.0
    is_coastal = bool(int(best_edge.get("is_coastal_ward", 1))) if best_edge else True
    drain_known = bool(int(best_edge.get("drainage_capacity_known", 0))) if best_edge else False
    near_sump = bool(int(best_edge.get("near_mapped_pumping_station", best_edge.get("drainage_data_known", 0)))) if best_edge else False
    basin = float(best_edge.get("basin_factor", 1.0)) if best_edge else 1.0
    is_elev = bool(int(best_edge.get("is_elevated", 0))) if best_edge else False
    s_class = str(best_edge.get("structure_class", "bridge_deck" if is_elev else "surface")) if best_edge else "unclassified"
    target_name = str(best_edge.get("name", "Mumbai Corridor")) if best_edge else "Mumbai Corridor"
    ward = str(best_edge.get("ward", "Mumbai")) if best_edge else "Mumbai"

    ev = resolve_corridor_evidence(best_mid[0], best_mid[1], reports, sensors, radius_m=550.0, incidents=incidents)
    rain_avail = bool(telemetry.get("rainfallAvailable", telemetry.get("rainfallMmHr") is not None))
    hydro = compute_segment_risk(
        elevation_m=elev,
        ground_elevation_m=ground_elev,
        slope_pct=slope_pct,
        hand_proxy_m=hand_proxy_m,
        dist_to_drainage_m=dist_drain,
        imperviousness_proxy_pct=imp_proxy,
        is_coastal_ward=is_coastal,
        drainage_capacity_known=drain_known,
        near_mapped_pumping_station=near_sump,
        basin_factor=basin,
        structure_class=s_class,
        is_elevated=is_elev,
        rainfall_1h_mm=float(telemetry["rainfall1hMm"]) if rain_avail and telemetry.get("rainfall1hMm") is not None else (float(telemetry["rainfallMmHr"]) if rain_avail and telemetry.get("rainfallMmHr") is not None else None),
        rainfall_6h_mm=float(telemetry["rainfall6hMm"]) if rain_avail and telemetry.get("rainfall6hMm") is not None else None,
        rainfall_24h_mm=float(telemetry["rainfall24hMm"]) if rain_avail and telemetry.get("rainfall24hMm") is not None else None,
        forecast_next_6h_mm=float(telemetry["forecastNext6hMm"]) if rain_avail and telemetry.get("forecastNext6hMm") is not None else None,
        tide_height_m=float(telemetry["tideHeightM"]) if telemetry.get("tideHeightM") is not None else None,
        rainfall_available=rain_avail,
        marine_available=bool(telemetry.get("marineAvailable", telemetry.get("tideHeightM") is not None)),
        drainage_efficiency_pct=float(telemetry.get("drainageEfficiencyPct") or 85.0),
        data_freshness=str(prov.get("weatherStatus") or prov.get("status", "live")),
        is_weather_fallback=bool(prov.get("isFallback", False)),
        citizen_reported_depth_cm=ev["citizen_reported_depth_cm"],
        citizen_report_evidence_status=ev["evidence_status"],
    )

    # Screening vehicle suitability strictly by 0-100 risk index ceiling (never uncalibrated cm prediction)
    r_score = float(hydro["risk_score"])
    max_vehicle = "Heavy Screening Only"
    for v_key in ["fire_truck", "suv", "ambulance", "sedan", "two_wheeler", "pedestrian"]:
        if r_score <= VEHICLE_THRESHOLDS[v_key]["max_screening_risk"]:
            max_vehicle = VEHICLE_THRESHOLDS[v_key]["label"]

    factors = list(hydro["factors"])
    if ev["citizen_reported_depth_cm"] is not None:
        factors.append(
            {
                "label": f"Citizen Report ({ev['evidence_status'].upper()})",
                "value": f"~{ev['citizen_reported_depth_cm']:.0f} cm user-submitted",
                "impactPct": 25,
                "description": "User-submitted observation within 550m; tracked strictly separately from heuristic model.",
            }
        )
    if ev["is_simulated_correlation"] and ev["simulated_sensor_depth_cm"] is not None:
        factors.append(
            {
                "label": "SIMULATED_SCENARIO_CORRELATION",
                "value": f"{ev['simulated_sensor_depth_cm']:.0f} cm (Virtual Sensor)",
                "impactPct": 15,
                "description": "Software-only virtual sensor overlap; does not alter real report verification.",
            }
        )

    summary_text = (
        f"{target_name} (Ward {ward}, {s_class.replace('_', ' ')}) scores {r_score:.0f}/100 "
        f"({hydro['risk_category'].upper()} heuristic risk; data quality: {hydro['data_quality_level']}). "
        f"{'Local SWD capacity unmapped — uncertainty penalty applied. ' if not drain_known else ''}"
        f"Model {MODEL_VERSION} • Weather state: {hydro['data_freshness'].upper()}."
    )

    return {
        "edgeId": resolved_edge_id,
        "snapDistanceM": snap_dist_m,
        "targetName": target_name,
        "ward": ward,
        "lat": round(best_mid[0], 6),
        "lng": round(best_mid[1], 6),
        "structureClass": s_class,
        "riskScore": hydro["risk_score"],
        "riskCategory": hydro["risk_category"],
        "dataQualityLevel": hydro["data_quality_level"],
        "confidence": hydro["confidence"],
        "missingInputs": hydro["missing_inputs"],
        "modelVersion": MODEL_VERSION,
        "predictionTime": hydro["prediction_time"],
        "forecastHorizon": FORECAST_HORIZON,
        "dataFreshness": hydro["data_freshness"],
        "evidenceStatus": ev["evidence_status"],
        "isSimulatedCorrelation": bool(ev["is_simulated_correlation"]),
        "simulatedClassification": ev["simulated_classification"],
        "citizenReportedDepthCm": ev["citizen_reported_depth_cm"],
        "simulatedSensorDepthCm": ev["simulated_sensor_depth_cm"],
        "handProxyM": hydro["hand_proxy_m"],
        "slopePct": hydro["slope_pct"],
        "imperviousnessProxyPct": hydro["imperviousness_proxy_pct"],
        "drainageCapacityKnown": hydro["drainage_capacity_known"],
        "nearMappedPumpingStation": hydro["near_mapped_pumping_station"],
        "severity": hydro["severity"],
        "tidalLockActive": hydro["tidal_context_pts"] >= 5.0,
        "maxSafeVehicle": max_vehicle,
        "summaryText": summary_text,
        "factors": factors,
        "telemetry": telemetry,
    }


class ScenarioCompareBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rainfallMmHr: float = Field(default=75.0, ge=0.0, le=250.0)
    rainfallDurationHours: float = Field(default=3.0, ge=0.5, le=24.0)
    tideHeightM: float = Field(default=4.4, ge=0.5, le=5.5)
    drainageEfficiencyPct: float = Field(default=75.0, ge=20.0, le=100.0)
    drainInterventionBoostPct: float = Field(default=0.0, ge=0.0, le=50.0)
    offlineMode: bool = False


def _summarize_hydro(g, hydro_map: dict) -> tuple[dict[str, Any], dict[str, list[float]]]:
    seen: set[tuple[str, str, str]] = set()
    scores: list[float] = []
    high_cnt = 0
    severe_cnt = 0
    ward_scores: dict[str, list[float]] = {}

    for u, v, _k, data, hkey in _iter_edges(g):
        s_class = str(data.get("structure_class", "surface"))
        pair = (min(u, v), max(u, v), s_class)
        if pair in seen:
            continue
        seen.add(pair)
        h = hydro_map[hkey]
        sc = float(h["risk_score"])
        scores.append(sc)
        if sc >= 50.0:
            high_cnt += 1
        if sc >= 75.0:
            severe_cnt += 1
        w = str(data.get("ward", "Mumbai"))
        ward_scores.setdefault(w, []).append(sc)

    n = max(1, len(scores))
    summary = {
        "avgRiskScore": round(sum(scores) / n, 1),
        "highRiskSegments": high_cnt,
        "severeSegments": severe_cnt,
    }
    return summary, ward_scores


@router.post("/scenarios/compare")
async def compare_what_if_scenario(request: Request, body: ScenarioCompareBody):
    """
    Reproducible What-If scenario comparison against current baseline.
    Uses unified `resolve_telemetry(...)` so scenario math matches map & explain endpoints.
    Strictly tagged `isSimulated = True` and never mutates real observations or evaluation history.
    """
    g = request.app.state.road_graph
    reports = report_store.list_active_reports(include_operator_details=False)
    sensors = sensor_store.list_active_sensors()

    baseline_tel = await resolve_telemetry(offline_mode=body.offlineMode)
    baseline_hydro = evaluate_graph_hydrology(g, baseline_tel, reports, sensors=[])
    base_sum, base_wards = _summarize_hydro(g, baseline_hydro)
    base_sum["dataFreshness"] = baseline_tel["provenance"]["status"]

    scen_tel = await resolve_telemetry(
        rainfall_mm_hr=body.rainfallMmHr,
        rainfall_duration_hours=body.rainfallDurationHours,
        tide_height_m=body.tideHeightM,
        drainage_efficiency_pct=body.drainageEfficiencyPct,
        drain_intervention_boost_pct=body.drainInterventionBoostPct,
        offline_mode=body.offlineMode,
    )
    scen_hydro = evaluate_graph_hydrology(g, scen_tel, reports, sensors=sensors)
    scen_sum, scen_wards = _summarize_hydro(g, scen_hydro)
    scen_sum["dataFreshness"] = "simulated"

    ward_deltas = []
    for w in set(base_wards.keys()) | set(scen_wards.keys()):
        b_avg = sum(base_wards.get(w, [0.0])) / max(1, len(base_wards.get(w, [])))
        s_avg = sum(scen_wards.get(w, [0.0])) / max(1, len(scen_wards.get(w, [])))
        ward_deltas.append(
            {
                "ward": w,
                "baselineRisk": round(b_avg, 1),
                "scenarioRisk": round(s_avg, 1),
                "delta": round(s_avg - b_avg, 1),
            }
        )
    ward_deltas.sort(key=lambda x: abs(x["delta"]), reverse=True)

    b_rain = f"{baseline_tel['rainfallMmHr']:.1f} mm/hr" if baseline_tel.get("rainfallMmHr") is not None else "Unavailable"
    b_tide = f"{baseline_tel['tideHeightM']:.2f}m" if baseline_tel.get("tideHeightM") is not None else "Unavailable"
    variables_changed = [
        f"Rainfall intensity: {b_rain} -> {body.rainfallMmHr:.1f} mm/hr ({body.rainfallDurationHours:.1f}h scenario profile)",
        f"Tide context estimate: {b_tide} -> {body.tideHeightM:.2f}m",
        f"Drainage efficiency assumption: {baseline_tel['drainageEfficiencyPct']}% -> {scen_tel['drainageEfficiencyPct']}%",
    ]
    if body.drainInterventionBoostPct > 0:
        variables_changed.append(
            f"Hypothetical simulation drain-clearance boost: +{body.drainInterventionBoostPct:.0f}% (NOT an actual BMC action)"
        )

    return {
        "isSimulated": True,
        "telemetry": scen_tel,
        "variablesChanged": variables_changed,
        "baselineSummary": base_sum,
        "scenarioSummary": scen_sum,
        "delta": {
            "avgRiskDelta": round(scen_sum["avgRiskScore"] - base_sum["avgRiskScore"], 1),
            "highRiskSegmentsDelta": scen_sum["highRiskSegments"] - base_sum["highRiskSegments"],
            "severeSegmentsDelta": scen_sum["severeSegments"] - base_sum["severeSegments"],
        },
        "topWardDeltas": ward_deltas[:8],
    }


class PumpSimulationBody(BaseModel):
    pumpCount: int = Field(default=3, ge=1, le=5)
    rainfallIntensityMmHr: float = Field(default=65.0, ge=0.0, le=250.0, allow_inf_nan=False)
    durationHours: float = Field(default=3.0, ge=0.5, le=24.0, allow_inf_nan=False)
    tideMeters: float = Field(default=3.5, ge=0.5, le=5.5, allow_inf_nan=False)
    drainageEfficiencyPct: float = Field(default=85.0, ge=20.0, le=100.0, allow_inf_nan=False)


@router.post("/simulate-pumps", dependencies=[Depends(require_civic_operator)])
async def simulate_pump_allocation(request: Request, body: PumpSimulationBody):
    """Deterministic greedy impact pass over highest-risk arterial hotspots for simulated dewatering pumps."""
    g = request.app.state.road_graph
    hotspots = getattr(request.app.state, "hotspots", []) or []
    telemetry = await resolve_telemetry(
        rainfall_mm_hr=body.rainfallIntensityMmHr,
        rainfall_duration_hours=body.durationHours,
        tide_height_m=body.tideMeters,
        drainage_efficiency_pct=body.drainageEfficiencyPct,
        drain_intervention_boost_pct=0.0,
        offline_mode=False,
    )
    reports = report_store.list_active_reports(include_operator_details=False)
    incidents = incident_store.list_public_incidents()
    hydro_map = evaluate_graph_hydrology(g, telemetry, reports, sensors=[], incidents=incidents)

    ranked = []
    for hs in hotspots:
        hs_lat = float(hs.get("lat", 19.07))
        hs_lng = float(hs.get("lng", 72.87))
        best_score = 0.0
        for u, v, k, data in g.edges(keys=True, data=True):
            mid = data.get("midpoint", (hs_lat, hs_lng))
            if abs(mid[0] - hs_lat) < 0.015 and abs(mid[1] - hs_lng) < 0.015:
                sc = float(hydro_map.get((u, v, k), {}).get("risk_score", 0.0))
                if sc > best_score:
                    best_score = sc
        drop = round(min(best_score, 18.0 + min(12.0, body.rainfallIntensityMmHr * 0.1)), 1)
        projected = round(max(0.0, best_score - drop), 1)
        ranked.append(
            {
                "name": hs.get("name", "Arterial Junction"),
                "ward": hs.get("ward", "Mumbai"),
                "lat": hs_lat,
                "lon": hs_lng,
                "currentRisk": round(best_score, 1),
                "projectedRisk": projected,
                "riskDropPts": drop,
                "nearbyHospitalsCount": int(hs.get("nearbyHospitalsCount", 1)),
            }
        )

    ranked.sort(key=lambda x: (x["riskDropPts"], x["currentRisk"]), reverse=True)
    selected = ranked[: body.pumpCount]
    mean_drop = round(sum(x["riskDropPts"] for x in selected) / max(1, len(selected)), 1)

    return {
        "isSimulated": True,
        "label": "RECOMMENDED · SIMULATED OPTIMISATION",
        "pumpCount": body.pumpCount,
        "recommendedJunctions": selected,
        "segmentsRelieved": len(selected) * 4,
        "meanRiskDropPts": mean_drop,
        "hospitalApproachesImproved": sum(x["nearbyHospitalsCount"] for x in selected),
    }
