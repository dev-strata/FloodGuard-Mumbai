from __future__ import annotations

from typing import Any

import networkx as nx

from app.config import VEHICLE_THRESHOLDS
from app.services.hydrology import compute_segment_risk, haversine_m
from app.services.routing import compute_edge_hazard_cost, find_nearest_node
from app.services.verification import resolve_corridor_evidence

# Documented Census of India 2011 / BMC 24-Ward Population Reference (approximate ward populations)
BMC_WARD_POPULATION_CENSUS_2011: dict[str, int] = {
    "A": 185014,
    "B": 127290,
    "C": 166161,
    "D": 346866,
    "E": 393286,
    "F/S": 360972,
    "F/N": 529034,
    "G/S": 377749,
    "G/N": 599039,
    "H/E": 557239,
    "H/W": 307581,
    "K/E": 823885,
    "K/W": 748688,
    "P/S": 463507,
    "P/N": 941366,
    "R/S": 691229,
    "R/C": 567919,
    "R/N": 431368,
    "L": 902225,
    "M/E": 807720,
    "M/W": 411893,
    "N": 619556,
    "S": 743783,
    "T": 341463,
}


def compute_medical_isolation(
    g: nx.DiGraph,
    hydro_map: dict[tuple[str, str], dict[str, Any]],
    hospitals: list[dict[str, Any]],
    hotspots: list[dict[str, Any]],
    telemetry: dict[str, Any],
    reports: list[dict[str, Any]],
    sensors: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """
    Assess estimated hospital approach accessibility for ambulance screening using
    v2.0 heuristic riskScore + evidence certainty + structural bridge/underpass context.
    Candidate staging points are clearly labelled simulated suggestions (not live 108 dispatch).
    """
    ambulance_profile = VEHICLE_THRESHOLDS["ambulance"]
    amb_max_risk = float(ambulance_profile["max_screening_risk"])
    lower_hazard_edges = [
        (u, v)
        for u, v in g.edges()
        if compute_edge_hazard_cost(g[u][v], hydro_map[(u, v)]) <= amb_max_risk
    ]
    passable_g = g.edge_subgraph(lower_hazard_edges)

    elevated_hubs = [nid for nid, data in g.nodes(data=True) if int(data.get("is_elevated", 0)) == 1]
    if not elevated_hubs:
        elevated_hubs = list(g.nodes())[:5]

    hospital_results: list[dict[str, Any]] = []
    accessible_count = 0
    restricted_count = 0
    isolated_count = 0

    for hosp in hospitals:
        h_lat, h_lng = float(hosp["lat"]), float(hosp["lng"])
        h_node = find_nearest_node(g, h_lat, h_lng)

        blocked_approaches = 0
        total_approaches = 0
        for u, v in g.edges():
            u_n, v_n = g.nodes[u], g.nodes[v]
            mid_lat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
            mid_lng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
            if u == h_node or v == h_node or haversine_m(h_lat, h_lng, mid_lat, mid_lng) <= 1300:
                total_approaches += 1
                if compute_edge_hazard_cost(g[u][v], hydro_map[(u, v)]) > amb_max_risk:
                    blocked_approaches += 1

        best_eta_mins: int | None = None
        if h_node in passable_g:
            sorted_hubs = sorted(
                elevated_hubs,
                key=lambda hn: haversine_m(h_lat, h_lng, float(g.nodes[hn]["y"]), float(g.nodes[hn]["x"])),
            )[:4]
            for hub in sorted_hubs:
                if hub == h_node:
                    best_eta_mins = 4
                    break
                if hub in passable_g:
                    try:
                        dist_m = nx.shortest_path_length(passable_g, hub, h_node, weight="length_m")
                        eta = max(3, int(round((dist_m / 1000.0) / 28.0 * 60.0)))
                        if best_eta_mins is None or eta < best_eta_mins:
                            best_eta_mins = eta
                    except nx.NetworkXNoPath:
                        continue

        staging_lat, staging_lng = h_lat, h_lng
        if blocked_approaches > 0:
            best_stage_dist = float("inf")
            for hn in elevated_hubs:
                d = haversine_m(h_lat, h_lng, float(g.nodes[hn]["y"]), float(g.nodes[hn]["x"]))
                if d < best_stage_dist:
                    best_stage_dist = d
                    staging_lat = float(g.nodes[hn]["y"])
                    staging_lng = float(g.nodes[hn]["x"])

        if best_eta_mins is None or (total_approaches > 0 and blocked_approaches >= max(2, total_approaches - 1)):
            iso_sev = "isolated"
            isolated_count += 1
            reachable = False
        elif blocked_approaches > 0 or (best_eta_mins is not None and best_eta_mins > 14):
            iso_sev = "restricted"
            restricted_count += 1
            reachable = True
        else:
            iso_sev = "accessible"
            accessible_count += 1
            reachable = True

        hospital_results.append(
            {
                "id": hosp["id"],
                "name": hosp["name"],
                "ward": hosp["ward"],
                "lat": h_lat,
                "lng": h_lng,
                "beds": int(hosp["beds"]),
                "traumaLevel": hosp["trauma_level"],
                "reachable": reachable,
                "nearestPassableEtaMins": best_eta_mins,
                "isolationSeverity": iso_sev,
                "blockedApproachesCount": blocked_approaches,
                "recommendedStagingLat": round(staging_lat, 6),
                "recommendedStagingLng": round(staging_lng, 6),
            }
        )

    isolation_zones: list[dict[str, Any]] = []
    standby_pins: list[dict[str, Any]] = []
    prov = telemetry.get("provenance", {})
    active_sensors = sensors or []

    for idx, spot in enumerate(hotspots):
        s_lat, s_lng = float(spot["lat"]), float(spot["lng"])
        ev = resolve_corridor_evidence(s_lat, s_lng, reports, active_sensors, radius_m=550.0)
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
            citizen_report_depth_cm=ev["observed_depth_cm"],
        )

        risk_score = float(hydro["risk_score"])
        if risk_score >= 48.0:
            nearest_hosp = min(
                hospitals,
                key=lambda h: haversine_m(s_lat, s_lng, float(h["lat"]), float(h["lng"])),
            )
            hosp_node = find_nearest_node(g, float(nearest_hosp["lat"]), float(nearest_hosp["lng"]))
            spot_node = find_nearest_node(g, s_lat, s_lng)

            amb_eta: int | None = None
            if spot_node in passable_g and hosp_node in passable_g:
                try:
                    d_m = nx.shortest_path_length(passable_g, spot_node, hosp_node, weight="length_m")
                    amb_eta = max(6, int(round((d_m / 1000.0) / 22.0 * 60.0)))
                except nx.NetworkXNoPath:
                    amb_eta = None

            status = "isolated" if (amb_eta is None or risk_score >= 70.0) else "delayed"
            ward = str(spot["ward"])
            ward_pop = BMC_WARD_POPULATION_CENSUS_2011.get(ward, 400000)
            catchment_share = 0.08 if status == "isolated" else 0.045
            pop_est = int(round(ward_pop * catchment_share))

            isolation_zones.append(
                {
                    "id": f"iso-{spot['id']}",
                    "ward": ward,
                    "name": spot["name"],
                    "centerLat": s_lat,
                    "centerLng": s_lng,
                    "radiusM": 680 if status == "isolated" else 480,
                    "estimatedPopulationAffected": pop_est,
                    "nearestHospitalName": nearest_hosp["name"],
                    "ambulanceEtaMins": amb_eta,
                    "status": status,
                    "reason": (
                        f"Risk {risk_score:.0f}/100 ({ev['evidence_status']}) exceeds ALS screening threshold ({amb_max_risk:.0f})"
                        if status == "isolated"
                        else f"Elevated hazard ({risk_score:.0f}/100) indicates likely detour delay"
                    ),
                }
            )

            best_pin_node = min(
                elevated_hubs,
                key=lambda hn: haversine_m(s_lat, s_lng, float(g.nodes[hn]["y"]), float(g.nodes[hn]["x"])),
            )
            standby_pins.append(
                {
                    "id": f"cand-{spot['id']}",
                    "callsign": f"CANDIDATE-{idx + 1:02d}",
                    "label": "Candidate Staging Location (Simulated)",
                    "isSimulated": True,
                    "screeningCriteria": f"Elevated node (is_elevated=1) nearest {spot['name']} outside high-risk basin",
                    "lat": round(float(g.nodes[best_pin_node]["y"]), 6),
                    "lng": round(float(g.nodes[best_pin_node]["x"]), 6),
                    "targetWard": ward,
                    "targetHotspot": spot["name"],
                    "reason": f"Candidate Staging Location (Simulated): elevated node ({g.nodes[best_pin_node]['label']}) outside {spot['name']} basin.",
                    "coverageRadiusKm": 2.4,
                }
            )

    total_delayed_citizens = sum(z["estimatedPopulationAffected"] for z in isolation_zones)

    return {
        "telemetry": telemetry,
        "populationSource": "Census of India 2011 (Brihanmumbai Municipal Corporation 24-Ward Reference)",
        "populationMethodology": "Estimated localized catchment exposure (4.5%–8.0% of ward Census 2011 population within 480–680m basin radius); analytical proxy only.",
        "disclaimer": "Software-only accessibility estimate — not connected to live 108 EMS dispatch.",
        "summary": {
            "totalHospitals": len(hospital_results),
            "accessibleHospitals": accessible_count,
            "restrictedHospitals": restricted_count,
            "isolatedHospitals": isolated_count,
            "isolatedZonesCount": len(isolation_zones),
            "estimatedCitizensInDelayedZones": total_delayed_citizens,
            "recommendedStandbyAmbulances": len(standby_pins),
        },
        "hospitals": hospital_results,
        "isolationZones": isolation_zones,
        "standbyPins": standby_pins[:10],
    }


def compute_civic_playbook(
    hotspots: list[dict[str, Any]],
    telemetry: dict[str, Any],
    reports: list[dict[str, Any]],
    sensors: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    tide = float(telemetry["tideHeightM"])
    tidal_lock = bool(telemetry.get("tidalLockActive", False))
    prov = telemetry.get("provenance", {})
    freshness = str(prov.get("status", "live"))
    active_sensors = sensors or []

    actions: list[dict[str, Any]] = []
    ward_stats: dict[str, dict[str, Any]] = {}

    for spot in hotspots:
        s_lat, s_lng = float(spot["lat"]), float(spot["lng"])
        ev = resolve_corridor_evidence(s_lat, s_lng, reports, active_sensors, radius_m=550.0)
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
            tide_height_m=tide,
            drainage_efficiency_pct=float(telemetry["drainageEfficiencyPct"]),
            data_freshness=freshness,
            is_weather_fallback=bool(prov.get("isFallback", False)),
            citizen_report_depth_cm=ev["observed_depth_cm"],
        )
        risk_score = float(hydro["risk_score"])
        recovery = int(hydro["drainage_recovery_mins"])
        ward = str(spot["ward"])
        ev_label = (
            f"{ev['evidence_status']} ({ev['active_reports_count']} reports)"
            + (" + Simulated Sensor" if ev["is_simulated_evidence"] else "")
        )

        w_entry = ward_stats.setdefault(
            ward,
            {"ward": ward, "scores": [], "activeHotspots": 0, "recoveries": []},
        )
        w_entry["scores"].append(risk_score)
        w_entry["recoveries"].append(recovery)
        if risk_score >= 45.0:
            w_entry["activeHotspots"] += 1

        if risk_score >= 70.0:
            is_subway = "subway" in spot["name"].lower()
            actions.append(
                {
                    "id": f"act-{spot['id']}",
                    "priority": "P0",
                    "ward": ward,
                    "title": f"RECOMMENDED (SIMULATED): {'Subway Closure & ' if is_subway else ''}Max Dewatering Suggestion",
                    "targetLocation": spot["name"],
                    "lat": s_lat,
                    "lng": s_lng,
                    "triggerMetric": f"Risk {risk_score:.0f}/100 • {hydro['confidence']} conf.",
                    "triggerRule": f"Rule: riskScore >= 70 on low-HAND ({hydro['hand_m']:.1f}m) basin",
                    "supportingEvidence": f"Evidence: {ev_label} • Freshness: {freshness.upper()}",
                    "isRecommendedSimulated": True,
                    "actionType": "subway_closure" if is_subway else ("floodgate_ops" if tidal_lock else "dewatering_pump"),
                    "etaToCriticalMins": 0,
                    "recommendedUnits": f"Suggested: 4x Dewatering Units ({spot.get('pumping_station', 'Local Sump')}) + Diversion Check",
                }
            )
        elif risk_score >= 45.0:
            actions.append(
                {
                    "id": f"act-{spot['id']}",
                    "priority": "P1",
                    "ward": ward,
                    "title": "RECOMMENDED (SIMULATED): Mobile Pump Staging & Light-Vehicle Advisory",
                    "targetLocation": spot["name"],
                    "lat": s_lat,
                    "lng": s_lng,
                    "triggerMetric": f"Risk {risk_score:.0f}/100 • HAND {hydro['hand_m']:.1f}m",
                    "triggerRule": "Rule: 45 <= riskScore < 70 with high urban imperviousness",
                    "supportingEvidence": f"Evidence: {ev_label} • Freshness: {freshness.upper()}",
                    "isRecommendedSimulated": True,
                    "actionType": "traffic_diversion",
                    "etaToCriticalMins": max(12, int(round((80.0 - risk_score) * 0.9))),
                    "recommendedUnits": "Suggested: 2x Mobile Dewatering Units + ROB Advisory Signage",
                }
            )
        elif risk_score >= 25.0:
            actions.append(
                {
                    "id": f"act-{spot['id']}",
                    "priority": "P2",
                    "ward": ward,
                    "title": "RECOMMENDED (SIMULATED): Stormwater Grating Inspection",
                    "targetLocation": spot["name"],
                    "lat": s_lat,
                    "lng": s_lng,
                    "triggerMetric": f"Risk {risk_score:.0f}/100 (Moderate)",
                    "triggerRule": "Rule: 25 <= riskScore < 45 preventive inspection threshold",
                    "supportingEvidence": f"Evidence: {ev_label} • Freshness: {freshness.upper()}",
                    "isRecommendedSimulated": True,
                    "actionType": "dewatering_pump",
                    "etaToCriticalMins": max(25, int(round((80.0 - risk_score) * 1.1))),
                    "recommendedUnits": f"Suggested: Ward {ward} Inspection Crew",
                }
            )

    if tidal_lock:
        actions.insert(
            0,
            {
                "id": "act-tidal-lock-master",
                "priority": "P0",
                "ward": "Coastal / Mithi",
                "title": "RECOMMENDED (SIMULATED): Coastal Outfall Tidal-Context Alert",
                "targetLocation": "Haji Ali, Cleveland Bunder, Gazdhar Bandh & Mithi Outfalls",
                "lat": 18.9827,
                "lng": 72.8124,
                "triggerMetric": f"Tide Context {tide:.2f}m >= 4.20m",
                "triggerRule": "Rule: Contextual marine tide >= 4.20m threshold on coastal basins",
                "supportingEvidence": f"Source: {telemetry.get('source')} • Contextual modifier only (not live gauge)",
                "isRecommendedSimulated": True,
                "actionType": "floodgate_ops",
                "etaToCriticalMins": 0,
                "recommendedUnits": "Suggested: Review coastal pumping station readiness (simulated alert)",
            },
        )

    ward_readiness = []
    for ward, ws in sorted(ward_stats.items()):
        max_r = max(ws["scores"]) if ws["scores"] else 0.0
        avg_rec = int(round(sum(ws["recoveries"]) / max(1, len(ws["recoveries"]))))
        pump_util = min(100, int(round(25 + max_r * 0.7 + (15 if tidal_lock else 0))))
        ward_readiness.append(
            {
                "ward": ward,
                "riskScore": round(max_r, 1),
                "activeHotspots": ws["activeHotspots"],
                "pumpUtilizationPct": pump_util,
                "avgRecoveryMins": avg_rec,
            }
        )

    ward_readiness.sort(key=lambda w: w["riskScore"], reverse=True)
    priority_order = {"P0": 0, "P1": 1, "P2": 2}
    actions.sort(key=lambda a: priority_order.get(a["priority"], 3))

    if tidal_lock or any(a["priority"] == "P0" for a in actions):
        alert_level = "RED_ALERT_TIDAL_LOCK" if tidal_lock else "ORANGE_ALERT"
    elif actions:
        alert_level = "ORANGE_ALERT"
    else:
        alert_level = "NORMAL"

    return {
        "telemetry": telemetry,
        "alertLevel": alert_level,
        "disclaimer": "All directives are RECOMMENDED (SIMULATED) decision-support suggestions — not official BMC orders.",
        "actions": actions[:14],
        "wardReadiness": ward_readiness,
    }
