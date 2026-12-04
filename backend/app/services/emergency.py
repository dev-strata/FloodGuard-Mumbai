from __future__ import annotations

from typing import Any

import networkx as nx

from app.config import VEHICLE_THRESHOLDS, settings
from app.services.hydrology import compute_segment_risk, haversine_m
from app.services.routing import compute_edge_hazard_cost, find_nearest_node
from app.services.verification import resolve_corridor_evidence

# Documented Census of India 2011 / BMC 24-Ward Resident Population Reference (Historical Baseline Only)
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
    g: nx.DiGraph | nx.MultiDiGraph,
    hydro_map: dict[Any, dict[str, Any]],
    hospitals: list[dict[str, Any]],
    hotspots: list[dict[str, Any]],
    telemetry: dict[str, Any],
    reports: list[dict[str, Any]],
    sensors: list[dict[str, Any]] | None = None,
    *,
    allow_simulated: bool = False,
) -> dict[str, Any]:
    """
    Software-only hospital accessibility screening over the OSM arterial backbone
    using v2.1-heuristic riskScore + exposure cost.
    Does NOT prove physical ambulance passability and is NOT connected to 108 EMS dispatch.
    """
    ambulance_profile = VEHICLE_THRESHOLDS["ambulance"]
    amb_max_risk = float(settings.ambulance_max_screening_risk)
    is_multi = isinstance(g, nx.MultiDiGraph)

    if is_multi:
        lower_hazard_edges = [
            (u, v, k)
            for u, v, k, ed in g.edges(keys=True, data=True)
            if not hydro_map[(u, v, k)].get("is_hard_blocked")
            and compute_edge_hazard_cost(ed, hydro_map[(u, v, k)], allow_simulated=allow_simulated) <= amb_max_risk
        ]
    else:
        lower_hazard_edges = [
            (u, v)
            for u, v, ed in g.edges(data=True)
            if not hydro_map[(u, v)].get("is_hard_blocked")
            and compute_edge_hazard_cost(ed, hydro_map[(u, v)], allow_simulated=allow_simulated) <= amb_max_risk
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
        edge_iter = g.edges(keys=True, data=True) if is_multi else ((u, v, 0, d) for u, v, d in g.edges(data=True))
        for u, v, k, ed in edge_iter:
            u_n, v_n = g.nodes[u], g.nodes[v]
            mid_lat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
            mid_lng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
            if u == h_node or v == h_node or haversine_m(h_lat, h_lng, mid_lat, mid_lng) <= 1300:
                total_approaches += 1
                h_key = (u, v, k) if is_multi else (u, v)
                if compute_edge_hazard_cost(ed, hydro_map[h_key], allow_simulated=allow_simulated) > amb_max_risk:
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
        if blocked_approaches > 0 and elevated_hubs:
            best_pin = min(
                elevated_hubs,
                key=lambda hn: haversine_m(h_lat, h_lng, float(g.nodes[hn]["y"]), float(g.nodes[hn]["x"])),
            )
            staging_lat = float(g.nodes[best_pin]["y"])
            staging_lng = float(g.nodes[best_pin]["x"])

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
            pop_est = int(round(ward_pop * catchment_share / 1000.0) * 1000)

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
                        else f"Elevated risk ({risk_score:.0f}/100) indicates likely arterial detour delay"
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
                    "reason": f"Candidate Staging Location (Simulated): elevated node ({g.nodes[best_pin_node]['label']}) near {spot['name']}.",
                    "coverageRadiusKm": 2.4,
                }
            )

    total_delayed_citizens = sum(z["estimatedPopulationAffected"] for z in isolation_zones)

    return {
        "telemetry": telemetry,
        "screeningThresholdRisk": amb_max_risk,
        "populationSource": "Census of India 2011 (Brihanmumbai Municipal Corporation 24-Ward Historical Baseline)",
        "populationMethodology": (
            "Coarse analytical proxy (4.5%–8.0% of historical Census 2011 resident ward population rounded to nearest 1,000); "
            "does NOT reflect post-2011 population growth, daytime commuter inflow, building occupancy, or dynamic displacement."
        ),
        "disclaimer": (
            f"Software-only hospital approach screening (arterial OSM graph only, risk threshold {amb_max_risk:.0f}/100, "
            "unmapped local drainage capacity) — NOT connected to 108 EMS dispatch and NOT proof of ambulance passability."
        ),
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
    tide = float(telemetry["tideHeightM"]) if telemetry.get("tideHeightM") is not None else None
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
            hand_proxy_m=float(spot.get("hand_proxy_m", spot.get("hand_m", 1.2))),
            dist_to_drainage_m=float(spot.get("dist_to_drainage_m", 800.0)),
            imperviousness_proxy_pct=float(spot.get("imperviousness_proxy_pct", spot.get("impervious_pct", 86.0))),
            is_coastal_ward=bool(spot.get("is_coastal_ward", True)),
            drainage_capacity_known=False,
            near_mapped_pumping_station=True,
            basin_factor=float(spot.get("basin_depth_factor", 1.25)),
            structure_class="underpass" if "subway" in spot["name"].lower() else "surface",
            rainfall_1h_mm=float(telemetry.get("rainfall1hMm") if telemetry.get("rainfall1hMm") is not None else (telemetry.get("rainfallMmHr") or 0.0)),
            rainfall_6h_mm=float(telemetry.get("rainfall6hMm") or 0.0),
            rainfall_24h_mm=float(telemetry.get("rainfall24hMm") or 0.0),
            forecast_next_6h_mm=float(telemetry.get("forecastNext6hMm") or 0.0),
            tide_height_m=tide,
            rainfall_available=bool(telemetry.get("rainfallAvailable", telemetry.get("rainfallMmHr") is not None)),
            marine_available=bool(telemetry.get("marineAvailable", tide is not None)),
            drainage_efficiency_pct=float(telemetry.get("drainageEfficiencyPct") or 85.0),
            data_freshness=freshness,
            is_weather_fallback=bool(prov.get("isFallback", False)),
            citizen_reported_depth_cm=ev["citizen_reported_depth_cm"],
            citizen_report_evidence_status=ev["evidence_status"],
        )
        risk_score = float(hydro["risk_score"])
        ward = str(spot["ward"])
        ev_label = (
            f"{ev['evidence_status']} ({ev['active_reports_count']} real report(s))"
            + (" + SIMULATED_SCENARIO_CORRELATION" if ev["is_simulated_correlation"] else "")
        )

        w_entry = ward_stats.setdefault(
            ward,
            {"ward": ward, "scores": [], "activeHotspots": 0},
        )
        w_entry["scores"].append(risk_score)
        if risk_score >= 45.0:
            w_entry["activeHotspots"] += 1

        if risk_score >= 70.0:
            is_subway = "subway" in spot["name"].lower()
            actions.append(
                {
                    "id": f"act-{spot['id']}",
                    "priority": "P0",
                    "ward": ward,
                    "title": (
                        "RECOMMENDED (SIMULATED): Traffic Barricade & Subway Approach Screening"
                        if is_subway
                        else "RECOMMENDED (SIMULATED): Sump Pump & Diversion Screening"
                    ),
                    "targetLocation": spot["name"],
                    "lat": s_lat,
                    "lng": s_lng,
                    "triggerMetric": f"Risk {risk_score:.0f}/100",
                    "triggerRule": "Rule R1: Heuristic riskScore >= 70 on chronic low-HAND subway/basin corridor",
                    "supportingEvidence": (
                        f"HAND proxy {hydro['hand_proxy_m']}m • Freshness: {freshness.upper()} • Evidence: {ev_label}"
                    ),
                    "isRecommendedSimulated": True,
                    "actionType": "subway_closure" if is_subway else "dewatering_pump",
                    "recommendedUnits": spot["recommended_action"],
                }
            )
        elif risk_score >= 45.0:
            actions.append(
                {
                    "id": f"act-{spot['id']}",
                    "priority": "P1",
                    "ward": ward,
                    "title": "RECOMMENDED (SIMULATED): Mobile Pump Standby Staging",
                    "targetLocation": spot["name"],
                    "lat": s_lat,
                    "lng": s_lng,
                    "triggerMetric": f"Risk {risk_score:.0f}/100",
                    "triggerRule": "Rule R2: Moderate-to-high riskScore 45–69 with coastal/drainage sensitivity",
                    "supportingEvidence": f"Model {hydro['model_version']} • Freshness: {freshness.upper()} • Evidence: {ev_label}",
                    "isRecommendedSimulated": True,
                    "actionType": "dewatering_pump",
                    "recommendedUnits": spot["pumping_station"],
                }
            )

    if tidal_lock and tide is not None:
        actions.insert(
            0,
            {
                "id": "act-tidal-outfalls",
                "priority": "P0",
                "ward": "Coastal",
                "title": "RECOMMENDED (SIMULATED): Coastal Sluice & Outfall Watch",
                "targetLocation": "Haji Ali, Worli, Love Grove & Cleveland Bunder Outfalls",
                "lat": 18.9935,
                "lng": 72.8110,
                "triggerMetric": f"Tide Est. {tide:.2f}m",
                "triggerRule": f"Rule R0: Modelled sea-level estimate >= {settings.tidal_lock_threshold_m:.1f}m context threshold",
                "supportingEvidence": f"Coastal sea-level model {tide:.2f}m ({telemetry.get('tideTrend', 'peak')}) • Freshness: {freshness.upper()}",
                "isRecommendedSimulated": True,
                "actionType": "floodgate_ops",
                "recommendedUnits": "Suggested review of gravity sluice gates & outfall pump readiness",
            },
        )

    ward_readiness = []
    for w, item in ward_stats.items():
        avg_sc = sum(item["scores"]) / max(1, len(item["scores"]))
        ward_readiness.append(
            {
                "ward": w,
                "riskScore": round(avg_sc, 1),
                "activeHotspots": item["activeHotspots"],
                "pumpUtilizationPct": min(98, int(round(30 + avg_sc * 0.72))),
            }
        )
    ward_readiness.sort(key=lambda x: x["riskScore"], reverse=True)

    alert_level = "NORMAL"
    if tidal_lock or any(a["priority"] == "P0" for a in actions):
        alert_level = "RED_ALERT_TIDAL_LOCK" if tidal_lock else "ORANGE_ALERT"
    elif actions:
        alert_level = "ORANGE_ALERT"

    return {
        "telemetry": telemetry,
        "alertLevel": alert_level,
        "disclaimer": (
            "All playbook items are RECOMMENDED (SIMULATED) decision-support screening triggers — "
            "NOT official BMC operational orders or authorized municipal deployments."
        ),
        "actions": actions[:12],
        "wardReadiness": ward_readiness,
    }
