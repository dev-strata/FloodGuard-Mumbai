from __future__ import annotations

from typing import Any

import networkx as nx

from app.config import VEHICLE_THRESHOLDS
from app.services.hydrology import compute_segment_hydrology, haversine_m, match_citizen_override
from app.services.routing import find_nearest_node


WARD_POPULATION_DENSITY_PROXY: dict[str, int] = {
    "A": 18500,
    "B": 24000,
    "E": 42000,
    "F/S": 48000,
    "F/N": 54000,
    "G/S": 51000,
    "G/N": 58000,
    "H/W": 39000,
    "H/E": 46000,
    "K/W": 62000,
    "K/E": 56000,
    "L": 74000,
    "M/W": 41000,
    "M/E": 68000,
    "N": 49000,
    "P/N": 61000,
    "R/S": 44000,
    "R/N": 38000,
    "S": 52000,
    "T": 34000,
}


def compute_medical_isolation(
    g: nx.DiGraph,
    hydro_map: dict[tuple[str, str], dict[str, Any]],
    hospitals: list[dict[str, Any]],
    hotspots: list[dict[str, Any]],
    telemetry: dict[str, Any],
    reports: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Compute ambulance (35 cm max depth) reachability for every Mumbai hospital,
    identify isolated flood basins, and propose optimal high-elevation ambulance standby pins.
    """
    ambulance_max_cm = float(VEHICLE_THRESHOLDS["ambulance"]["max_safe_cm"])
    passable_edges = [(u, v) for u, v in g.edges() if float(hydro_map[(u, v)]["depth_cm"]) <= ambulance_max_cm]
    passable_g = g.edge_subgraph(passable_edges)

    # Identify regional hub anchors (elevated WEH/EEH/Freeway nodes) to measure hospital access
    elevated_hubs = [
        nid for nid, data in g.nodes(data=True) if int(data.get("is_elevated", 0)) == 1
    ]
    if not elevated_hubs:
        elevated_hubs = list(g.nodes())[:5]

    hospital_results: list[dict[str, Any]] = []
    accessible_count = 0
    restricted_count = 0
    isolated_count = 0

    for hosp in hospitals:
        h_lat, h_lng = float(hosp["lat"]), float(hosp["lng"])
        h_node = find_nearest_node(g, h_lat, h_lng)

        # Count blocked approaches connected to hospital node or within 1.2km
        blocked_approaches = 0
        total_approaches = 0
        for u, v in g.edges():
            u_n, v_n = g.nodes[u], g.nodes[v]
            mid_lat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
            mid_lng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
            if u == h_node or v == h_node or haversine_m(h_lat, h_lng, mid_lat, mid_lng) <= 1300:
                total_approaches += 1
                if float(hydro_map[(u, v)]["depth_cm"]) > ambulance_max_cm:
                    blocked_approaches += 1

        # Check reachability from nearest elevated regional hubs on passable ambulance graph
        best_eta_mins: int | None = None
        if h_node in passable_g:
            # Find 3 closest elevated hubs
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

        # Nearest passable staging point (if direct approach is partially flooded)
        staging_lat, staging_lng = h_lat, h_lng
        if blocked_approaches > 0:
            # Pick closest elevated node with passable outgoing roads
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

    # Evaluate Isolation Zones & Ambulance Standby Pins around flood hotspots
    isolation_zones: list[dict[str, Any]] = []
    standby_pins: list[dict[str, Any]] = []
    rain = float(telemetry["rainfallMmHr"])
    tide = float(telemetry["tideHeightM"])
    eff = float(telemetry["drainageEfficiencyPct"])

    for idx, spot in enumerate(hotspots):
        s_lat, s_lng = float(spot["lat"]), float(spot["lng"])
        override_cm = match_citizen_override(s_lat, s_lng, reports, radius_m=550.0)
        hydro = compute_segment_hydrology(
            elevation_m=float(spot["elevation_m"]),
            twi=float(spot["twi"]),
            basin_factor=float(spot.get("basin_depth_factor", 1.25)),
            is_elevated=False,
            rainfall_mm_hr=rain,
            tide_height_m=tide,
            drainage_efficiency_pct=eff,
            citizen_override_cm=override_cm,
        )

        depth = float(hydro["depth_cm"])
        if depth >= 22.0:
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

            status = "isolated" if (amb_eta is None or depth >= 36.0) else "delayed"
            ward = str(spot["ward"])
            pop_est = int(WARD_POPULATION_DENSITY_PROXY.get(ward, 40000) * (0.45 if status == "isolated" else 0.25))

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
                        f"Depth {depth:.0f} cm exceeds 35 cm ALS ambulance intake limit"
                        if status == "isolated"
                        else f"Partial inundation ({depth:.0f} cm) forces elevated detour"
                    ),
                }
            )

            # Find nearest passable elevated staging node for 108 Ambulance Standby
            best_pin_node = min(
                elevated_hubs,
                key=lambda hn: haversine_m(s_lat, s_lng, float(g.nodes[hn]["y"]), float(g.nodes[hn]["x"])),
            )
            standby_pins.append(
                {
                    "id": f"amb-{spot['id']}",
                    "callsign": f"108-MUM-{idx + 1:02d}",
                    "lat": round(float(g.nodes[best_pin_node]["y"]), 6),
                    "lng": round(float(g.nodes[best_pin_node]["x"]), 6),
                    "targetWard": ward,
                    "targetHotspot": spot["name"],
                    "reason": f"Pre-staged on dry elevated deck ({g.nodes[best_pin_node]['label']}) outside {spot['name']} basin.",
                    "coverageRadiusKm": 2.4,
                }
            )

    total_delayed_citizens = sum(z["estimatedPopulationAffected"] for z in isolation_zones)

    return {
        "telemetry": telemetry,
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
) -> dict[str, Any]:
    rain = float(telemetry["rainfallMmHr"])
    tide = float(telemetry["tideHeightM"])
    eff = float(telemetry["drainageEfficiencyPct"])
    tidal_lock = bool(telemetry.get("tidalLockActive", False))

    actions: list[dict[str, Any]] = []
    ward_stats: dict[str, dict[str, Any]] = {}

    for spot in hotspots:
        s_lat, s_lng = float(spot["lat"]), float(spot["lng"])
        override_cm = match_citizen_override(s_lat, s_lng, reports, radius_m=550.0)
        hydro = compute_segment_hydrology(
            elevation_m=float(spot["elevation_m"]),
            twi=float(spot["twi"]),
            basin_factor=float(spot.get("basin_depth_factor", 1.25)),
            is_elevated=False,
            rainfall_mm_hr=rain,
            tide_height_m=tide,
            drainage_efficiency_pct=eff,
            citizen_override_cm=override_cm,
        )
        depth = float(hydro["depth_cm"])
        recovery = int(hydro["drainage_recovery_mins"])
        ward = str(spot["ward"])

        w_entry = ward_stats.setdefault(
            ward,
            {"ward": ward, "depths": [], "activeHotspots": 0, "recoveries": []},
        )
        w_entry["depths"].append(depth)
        w_entry["recoveries"].append(recovery)
        if depth >= 15.0:
            w_entry["activeHotspots"] += 1

        if depth >= 35.0:
            is_subway = "subway" in spot["name"].lower()
            actions.append(
                {
                    "id": f"act-{spot['id']}",
                    "priority": "P0",
                    "ward": ward,
                    "title": f"{'Close Subway & ' if is_subway else ''}Max-Out Dewatering Pumps",
                    "targetLocation": spot["name"],
                    "lat": s_lat,
                    "lng": s_lng,
                    "triggerMetric": f"{depth:.0f} cm depth • Recovery {recovery}m",
                    "actionType": "subway_closure" if is_subway else ("floodgate_ops" if tidal_lock else "dewatering_pump"),
                    "etaToCriticalMins": 0,
                    "recommendedUnits": f"4x 1000m³/hr Pumps ({spot.get('pumping_station', 'BMC Sump')}) + Traffic Police Barricade",
                }
            )
        elif depth >= 20.0:
            actions.append(
                {
                    "id": f"act-{spot['id']}",
                    "priority": "P1",
                    "ward": ward,
                    "title": "Deploy Mobile Pumps & Divert Light Vehicles",
                    "targetLocation": spot["name"],
                    "lat": s_lat,
                    "lng": s_lng,
                    "triggerMetric": f"{depth:.0f} cm depth • TWI {spot['twi']:.1f}",
                    "actionType": "traffic_diversion",
                    "etaToCriticalMins": max(12, int(round((40.0 - depth) * 1.4))),
                    "recommendedUnits": f"2x Mobile Dewatering Units + ROB/Flyover Signage",
                }
            )
        elif depth >= 10.0:
            actions.append(
                {
                    "id": f"act-{spot['id']}",
                    "priority": "P2",
                    "ward": ward,
                    "title": "Pre-Stage Pump Crew & Clear Stormwater Gratings",
                    "targetLocation": spot["name"],
                    "lat": s_lat,
                    "lng": s_lng,
                    "triggerMetric": f"{depth:.0f} cm rising runoff",
                    "actionType": "dewatering_pump",
                    "etaToCriticalMins": max(25, int(round((40.0 - depth) * 1.8))),
                    "recommendedUnits": f"Ward {ward} Rapid Response Silt-Clearance Van",
                }
            )

    if tidal_lock:
        actions.insert(
            0,
            {
                "id": "act-tidal-lock-master",
                "priority": "P0",
                "ward": "Coastal / Mithi",
                "title": "Engage Arabian Sea Tidal-Lock Outfall Gates",
                "targetLocation": "Haji Ali, Cleveland Bunder, Gazdhar Bandh & Mithi Outfalls",
                "lat": 18.9827,
                "lng": 72.8124,
                "triggerMetric": f"Tide {tide:.2f}m ≥ 4.20m threshold",
                "actionType": "floodgate_ops",
                "etaToCriticalMins": 0,
                "recommendedUnits": "All 6 BMC Coastal Pumping Stations on Forced Discharge",
            },
        )

    ward_readiness = []
    for ward, ws in sorted(ward_stats.items()):
        max_d = max(ws["depths"]) if ws["depths"] else 0.0
        avg_rec = int(round(sum(ws["recoveries"]) / max(1, len(ws["recoveries"]))))
        risk_score = min(100, int(round(max_d * 1.8 + (15 if tidal_lock else 0))))
        pump_util = min(100, int(round(35 + max_d * 1.3 + (20 if tidal_lock else 0))))
        ward_readiness.append(
            {
                "ward": ward,
                "riskScore": risk_score,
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
        "actions": actions[:14],
        "wardReadiness": ward_readiness,
    }
