from __future__ import annotations

import json
from pathlib import Path
from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from app.config import VEHICLE_THRESHOLDS, settings
from app.services.hydrology import (
    FORECAST_HORIZON,
    MODEL_VERSION,
    compute_segment_risk,
    evaluate_graph_hydrology,
    haversine_m,
    match_citizen_override,
)
from app.services.sensors import sensor_store
from app.services.supabase_db import report_store
from app.services.verification import resolve_corridor_evidence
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


@router.get("/geospatial-manifest")
async def get_geospatial_manifest():
    manifest_path = Path(settings.data_dir) / "geospatial_manifest.json"
    if manifest_path.exists():
        return json.loads(manifest_path.read_text(encoding="utf-8"))
    return {"datasets": [], "note": "Run scripts/enrich_mumbai_features.py to generate manifest."}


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
    sensors = sensor_store.list_active_sensors()
    hydro_map = evaluate_graph_hydrology(g, telemetry, reports, sensors=sensors)

    features = []
    counts = {"safe": 0, "caution": 0, "deep": 0, "critical": 0}
    tidal_lock_corridors = 0
    recovery_sum = 0
    risk_sum = 0.0
    uncertain_drainage = 0
    predicted_only = 0
    observed_corroborated = 0
    seen_undirected: set[tuple[str, str]] = set()

    for u, v, data in g.edges(data=True):
        pair = (min(u, v), max(u, v))
        if pair in seen_undirected:
            continue
        seen_undirected.add(pair)

        hydro = hydro_map[(u, v)]
        sev = hydro["severity"]
        counts[sev] += 1
        if hydro["tidal_context_pts"] >= 5.0:
            tidal_lock_corridors += 1
        if not hydro["drainage_data_known"]:
            uncertain_drainage += 1
        ev_status = str(hydro.get("evidence_status", "predicted_risk"))
        if ev_status == "predicted_risk":
            predicted_only += 1
        else:
            observed_corroborated += 1
        recovery_sum += int(hydro["drainage_recovery_mins"])
        risk_sum += float(hydro["risk_score"])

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
                    "handM": float(hydro["hand_m"]),
                    "slopePct": float(hydro["slope_pct"]),
                    "imperviousPct": float(hydro["impervious_pct"]),
                    "drainageDataKnown": bool(hydro["drainage_data_known"]),
                    "twi": float(data.get("twi", 7.0)),
                    "riskScore": float(hydro["risk_score"]),
                    "riskCategory": hydro["risk_category"],
                    "confidence": hydro["confidence"],
                    "missingInputs": hydro["missing_inputs"],
                    "modelVersion": hydro["model_version"],
                    "predictionTime": hydro["prediction_time"],
                    "forecastHorizon": hydro["forecast_horizon"],
                    "dataFreshness": hydro["data_freshness"],
                    "evidenceStatus": ev_status,
                    "isSimulatedEvidence": bool(hydro.get("is_simulated_evidence", False)),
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
    sensors = sensor_store.list_active_sensors()
    prov = telemetry.get("provenance", {})

    out = []
    for spot in hotspots:
        s_lat, s_lng = float(spot["lat"]), float(spot["lng"])
        ev = resolve_corridor_evidence(s_lat, s_lng, reports, sensors, radius_m=550.0)
        override_cm = ev["observed_depth_cm"]
        nearby_reports = ev["active_reports_count"]
        hydro = compute_segment_risk(
            elevation_m=float(spot.get("dem_elevation_m", spot["elevation_m"])),
            slope_pct=0.45,
            hand_m=float(spot.get("hand_m", 1.2)),
            dist_to_drainage_m=float(spot.get("dist_to_drainage_m", 800.0)),
            impervious_pct=float(spot.get("impervious_pct", 86.0)),
            is_coastal_ward=bool(spot.get("is_coastal_ward", True)),
            drainage_data_known=bool(spot.get("drainage_data_known", True)),
            basin_factor=float(spot.get("basin_depth_factor", 1.25)),
            is_elevated=False,
            rainfall_1h_mm=float(telemetry.get("rainfall1hMm", telemetry["rainfallMmHr"])),
            rainfall_6h_mm=float(telemetry.get("rainfall6hMm", telemetry["rainfallMmHr"] * 2.0)),
            rainfall_24h_mm=float(telemetry.get("rainfall24hMm", telemetry["rainfallMmHr"] * 4.0)),
            forecast_next_6h_mm=float(telemetry.get("forecastNext6hMm", telemetry["rainfallMmHr"] * 1.5)),
            tide_height_m=float(telemetry["tideHeightM"]),
            drainage_efficiency_pct=float(telemetry["drainageEfficiencyPct"]),
            data_freshness=str(prov.get("status", "live")),
            is_weather_fallback=bool(prov.get("isFallback", False)),
            citizen_report_depth_cm=override_cm,
        )
        out.append(
            {
                "id": spot["id"],
                "name": spot["name"],
                "ward": spot["ward"],
                "lat": s_lat,
                "lng": s_lng,
                "elevationM": float(spot.get("dem_elevation_m", spot["elevation_m"])),
                "handM": float(hydro["hand_m"]),
                "imperviousPct": float(hydro["impervious_pct"]),
                "drainageDataKnown": bool(hydro["drainage_data_known"]),
                "twi": float(spot["twi"]),
                "pumpingStation": spot["pumping_station"],
                "riskScore": float(hydro["risk_score"]),
                "riskCategory": hydro["risk_category"],
                "confidence": hydro["confidence"],
                "missingInputs": hydro["missing_inputs"],
                "modelVersion": hydro["model_version"],
                "evidenceStatus": ev["evidence_status"],
                "depthCm": float(hydro["depth_cm"]),
                "severity": hydro["severity"],
                "tidalLockActive": float(hydro["tidal_context_pts"]) >= 5.0,
                "drainageRecoveryMins": int(hydro["drainage_recovery_mins"]),
                "citizenReportsCount": nearby_reports,
                "recommendedAction": spot["recommended_action"],
            }
        )

    out.sort(key=lambda x: x["riskScore"], reverse=True)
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
    sensors = sensor_store.list_active_sensors()
    prov = telemetry.get("provenance", {})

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
    ground_elev = float(best_edge.get("ground_elevation_m", elev)) if best_edge else elev
    slope_pct = float(best_edge.get("slope_pct", 1.0)) if best_edge else 1.0
    hand_m = float(best_edge.get("hand_m", 2.5)) if best_edge else 2.5
    dist_drain = float(best_edge.get("dist_to_drainage_m", 1200.0)) if best_edge else 1200.0
    imp_pct = float(best_edge.get("impervious_pct", 82.0)) if best_edge else 82.0
    is_coastal = bool(int(best_edge.get("is_coastal_ward", 1))) if best_edge else True
    drain_known = bool(int(best_edge.get("drainage_data_known", 0))) if best_edge else False
    basin = float(best_edge.get("basin_factor", 1.0)) if best_edge else 1.0
    is_elev = bool(int(best_edge.get("is_elevated", 0))) if best_edge else False
    target_name = str(best_edge.get("name", "Mumbai Corridor")) if best_edge else "Mumbai Corridor"
    ward = str(best_edge.get("ward", "Mumbai")) if best_edge else "Mumbai"

    ev = resolve_corridor_evidence(best_mid[0], best_mid[1], reports, sensors, radius_m=550.0)
    override_cm = ev["observed_depth_cm"]
    hydro = compute_segment_risk(
        elevation_m=elev,
        ground_elevation_m=ground_elev,
        slope_pct=slope_pct,
        hand_m=hand_m,
        dist_to_drainage_m=dist_drain,
        impervious_pct=imp_pct,
        is_coastal_ward=is_coastal,
        drainage_data_known=drain_known,
        basin_factor=basin,
        is_elevated=is_elev,
        rainfall_1h_mm=float(telemetry.get("rainfall1hMm", telemetry["rainfallMmHr"])),
        rainfall_6h_mm=float(telemetry.get("rainfall6hMm", telemetry["rainfallMmHr"] * 2.0)),
        rainfall_24h_mm=float(telemetry.get("rainfall24hMm", telemetry["rainfallMmHr"] * 4.0)),
        forecast_next_6h_mm=float(telemetry.get("forecastNext6hMm", telemetry["rainfallMmHr"] * 1.5)),
        tide_height_m=float(telemetry["tideHeightM"]),
        drainage_efficiency_pct=float(telemetry["drainageEfficiencyPct"]),
        data_freshness=str(prov.get("status", "live")),
        is_weather_fallback=bool(prov.get("isFallback", False)),
        citizen_report_depth_cm=override_cm,
    )

    depth = float(hydro["depth_cm"])
    max_vehicle = "Heavy Screening Only"
    for v_key in ["pedestrian", "two_wheeler", "sedan", "ambulance", "suv", "fire_truck"]:
        if depth <= VEHICLE_THRESHOLDS[v_key]["max_safe_cm"]:
            max_vehicle = VEHICLE_THRESHOLDS[v_key]["label"]
            break

    factors = list(hydro["factors"])
    if hydro["citizen_override_active"] and override_cm is not None:
        factors.append(
            {
                "label": "Nearby Citizen Report (Unverified)",
                "value": f"~{override_cm:.0f} cm reported",
                "impactPct": 25,
                "description": "Recent crowd report within 550m flagged separately from heuristic model.",
            }
        )

    summary_text = (
        f"{target_name} (Ward {ward}) scores {hydro['risk_score']:.0f}/100 "
        f"({hydro['risk_category'].upper()} heuristic risk, {hydro['confidence']} confidence). "
        f"{'Drainage unmapped locally — uncertainty buffer applied. ' if not drain_known else ''}"
        f"Model {MODEL_VERSION} • Freshness: {hydro['data_freshness'].upper()}."
    )

    return {
        "targetName": target_name,
        "ward": ward,
        "lat": round(best_mid[0], 6),
        "lng": round(best_mid[1], 6),
        "riskScore": hydro["risk_score"],
        "riskCategory": hydro["risk_category"],
        "confidence": hydro["confidence"],
        "missingInputs": hydro["missing_inputs"],
        "modelVersion": MODEL_VERSION,
        "predictionTime": hydro["prediction_time"],
        "forecastHorizon": FORECAST_HORIZON,
        "dataFreshness": hydro["data_freshness"],
        "evidenceStatus": ev["evidence_status"],
        "isSimulatedEvidence": ev["is_simulated_evidence"],
        "handM": hydro["hand_m"],
        "slopePct": hydro["slope_pct"],
        "imperviousPct": hydro["impervious_pct"],
        "drainageDataKnown": hydro["drainage_data_known"],
        "depthCm": depth,
        "severity": hydro["severity"],
        "tidalLockActive": hydro["tidal_context_pts"] >= 5.0,
        "drainageRecoveryMins": hydro["drainage_recovery_mins"],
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


def _summarize_hydro(g, hydro_map: dict) -> tuple[dict, dict[str, list[float]]]:
    seen: set[tuple[str, str]] = set()
    scores: list[float] = []
    high_cnt = 0
    severe_cnt = 0
    rec_sum = 0
    ward_scores: dict[str, list[float]] = {}

    for u, v, data in g.edges(data=True):
        pair = (min(u, v), max(u, v))
        if pair in seen:
            continue
        seen.add(pair)
        h = hydro_map[(u, v)]
        sc = float(h["risk_score"])
        scores.append(sc)
        if sc >= 50.0:
            high_cnt += 1
        if sc >= 75.0:
            severe_cnt += 1
        rec_sum += int(h["drainage_recovery_mins"])
        w = str(data.get("ward", "Mumbai"))
        ward_scores.setdefault(w, []).append(sc)

    n = max(1, len(scores))
    summary = {
        "avgRiskScore": round(sum(scores) / n, 1),
        "highRiskSegments": high_cnt,
        "severeSegments": severe_cnt,
        "avgRecoveryMins": int(round(rec_sum / n)),
    }
    return summary, ward_scores


@router.post("/scenarios/compare")
async def compare_what_if_scenario(request: Request, body: ScenarioCompareBody):
    """
    Reproducible What-If scenario comparison against current baseline.
    Strictly tagged `isSimulated = True` and never written to real observation/evaluation logs.
    """
    g = request.app.state.road_graph
    reports = report_store.list_active_reports()
    sensors = sensor_store.list_active_sensors()

    baseline_tel = await resolve_telemetry(offline_mode=body.offlineMode)
    baseline_hydro = evaluate_graph_hydrology(g, baseline_tel, reports, sensors=sensors)
    base_sum, base_wards = _summarize_hydro(g, baseline_hydro)
    base_sum["dataFreshness"] = baseline_tel["provenance"]["status"]

    eff_after = min(100.0, body.drainageEfficiencyPct + body.drainInterventionBoostPct)
    scen_tel = await resolve_telemetry(
        rainfall_mm_hr=body.rainfallMmHr,
        tide_height_m=body.tideHeightM,
        drainage_efficiency_pct=eff_after,
        offline_mode=body.offlineMode,
    )
    # Scale 6h accumulation by scenario duration for multi-hour stress tests
    scen_tel["rainfall6hMm"] = round(body.rainfallMmHr * min(6.0, body.rainfallDurationHours), 1)
    scen_tel["rainfall24hMm"] = round(
        max(float(scen_tel["rainfall24hMm"]), body.rainfallMmHr * min(12.0, body.rainfallDurationHours)),
        1,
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

    variables_changed = [
        f"Rainfall: {baseline_tel['rainfallMmHr']} -> {body.rainfallMmHr:.1f} mm/hr ({body.rainfallDurationHours:.1f}h duration)",
        f"Tide context: {baseline_tel['tideHeightM']} -> {body.tideHeightM:.2f}m",
        f"Drainage efficiency: {baseline_tel['drainageEfficiencyPct']}% -> {eff_after:.0f}%",
    ]
    if body.drainInterventionBoostPct > 0:
        variables_changed.append(f"Hypothetical drain clearance boost: +{body.drainInterventionBoostPct:.0f}%")

    return {
        "isSimulated": True,
        "variablesChanged": variables_changed,
        "baselineSummary": base_sum,
        "scenarioSummary": scen_sum,
        "delta": {
            "avgRiskDelta": round(scen_sum["avgRiskScore"] - base_sum["avgRiskScore"], 1),
            "highRiskSegmentsDelta": scen_sum["highRiskSegments"] - base_sum["highRiskSegments"],
            "severeSegmentsDelta": scen_sum["severeSegments"] - base_sum["severeSegments"],
            "avgRecoveryMinsDelta": scen_sum["avgRecoveryMins"] - base_sum["avgRecoveryMins"],
        },
        "topWardDeltas": ward_deltas[:8],
    }
