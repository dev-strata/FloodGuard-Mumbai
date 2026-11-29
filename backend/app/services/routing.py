from __future__ import annotations

import json
from typing import Any

import networkx as nx

from app.config import VEHICLE_THRESHOLDS
from app.services.hydrology import haversine_m


def find_nearest_node_with_distance(g: nx.DiGraph, lat: float, lng: float) -> tuple[str, float]:
    best_id = None
    best_dist = float("inf")
    for nid, data in g.nodes(data=True):
        d = haversine_m(lat, lng, float(data["y"]), float(data["x"]))
        if d < best_dist:
            best_dist = d
            best_id = str(nid)
    if best_id is None:
        raise ValueError("Road graph is empty")
    return best_id, round(best_dist, 1)


def find_nearest_node(g: nx.DiGraph, lat: float, lng: float) -> str:
    nid, _ = find_nearest_node_with_distance(g, lat, lng)
    return nid


def compute_edge_hazard_cost(edge: dict[str, Any], hydro: dict[str, Any]) -> float:
    """
    Compute effective hazard exposure score (0 - 130+) for routing from:
      - Heuristic riskScore (0 - 100)
      - Evidence verification certainty (verified > corroborated > reported > predicted)
      - Data freshness (stale/offline adds cautious buffer)
      - Drainage uncertainty (unmapped SWD adds +8.0 exposure so missing data is never free)
      - Structural vulnerability (low-HAND underpass vs elevated flyover/bridge)
    """
    base_risk = float(hydro.get("risk_score", 0.0))
    ev_status = str(hydro.get("evidence_status", "predicted_risk"))
    freshness = str(hydro.get("data_freshness", "live"))
    drainage_known = bool(hydro.get("drainage_data_known", True))
    is_elevated = bool(int(edge.get("is_elevated", 0)))
    hand_m = float(hydro.get("hand_m", edge.get("hand_m", 3.0)))

    evidence_mult = {
        "verified": 1.30,
        "corroborated": 1.22,
        "reported": 1.08,
        "predicted_risk": 1.00,
    }.get(ev_status, 1.00)

    if hydro.get("is_simulated_evidence"):
        evidence_mult = max(evidence_mult, 1.20)

    uncertainty_add = 0.0
    if not drainage_known and not is_elevated:
        uncertainty_add += 8.0
    if freshness in ("stale", "offline"):
        uncertainty_add += 6.0
    if not is_elevated and hand_m < 2.0 and base_risk >= 25.0:
        uncertainty_add += 5.0

    if is_elevated:
        return round(min(28.0, base_risk * 0.85), 1)
    return round(min(140.0, base_risk * evidence_mult + uncertainty_add), 1)


def _path_to_geometry_and_stats(
    g: nx.DiGraph,
    path: list[str],
    hydro_map: dict[tuple[str, str], dict[str, Any]],
    vehicle_profile: dict[str, Any],
    strategy: str,
) -> dict[str, Any]:
    max_screen_risk = float(vehicle_profile["max_screening_risk"])
    max_safe_cm = float(vehicle_profile["max_safe_cm"])
    base_speed_mps = (float(vehicle_profile["speed_kmh"]) * 1000.0) / 3600.0

    coords: list[list[float]] = []
    total_dist_m = 0.0
    total_time_s = 0.0
    max_risk = 0.0
    weighted_risk_sum = 0.0
    max_depth = 0.0
    weighted_depth_sum = 0.0
    high_hazard_count = 0
    uncertain_drainage_count = 0
    corroborated_count = 0
    warnings: list[dict[str, Any]] = []
    turn_hints: list[str] = []
    seen_roads: set[str] = set()

    for i in range(len(path) - 1):
        u, v = path[i], path[i + 1]
        edge = g[u][v]
        hydro = hydro_map[(u, v)]
        eff_hazard = compute_edge_hazard_cost(edge, hydro)

        seg_coords = json.loads(edge.get("coords_json", "[]"))
        if not seg_coords:
            seg_coords = [
                [float(g.nodes[u]["x"]), float(g.nodes[u]["y"])],
                [float(g.nodes[v]["x"]), float(g.nodes[v]["y"])],
            ]
        if coords and seg_coords:
            coords.extend(seg_coords[1:])
        else:
            coords.extend(seg_coords)

        len_m = float(edge.get("length_m", 300.0))
        risk_score = float(hydro.get("risk_score", 0.0))
        depth_cm = float(hydro.get("depth_cm", 0.0))
        severity = str(hydro.get("severity", "safe"))
        ev_status = str(hydro.get("evidence_status", "predicted_risk"))
        road_name = str(edge.get("name", "Mumbai Road"))

        total_dist_m += len_m
        max_risk = max(max_risk, eff_hazard)
        weighted_risk_sum += eff_hazard * len_m
        max_depth = max(max_depth, depth_cm)
        weighted_depth_sum += depth_cm * len_m

        if not bool(hydro.get("drainage_data_known", True)):
            uncertain_drainage_count += 1
        if ev_status in ("corroborated", "verified") or hydro.get("is_simulated_evidence"):
            corroborated_count += 1

        if eff_hazard > max_screen_risk:
            high_hazard_count += 1
            speed_factor = 0.22
        elif eff_hazard >= 45.0:
            speed_factor = 0.50
        elif eff_hazard >= 25.0:
            speed_factor = 0.75
        else:
            speed_factor = 1.0

        hw = str(edge.get("highway", "primary"))
        hw_mult = 1.35 if hw in ("motorway", "trunk") else (1.1 if hw == "primary" else 0.9)
        eff_speed = max(1.2, base_speed_mps * hw_mult * speed_factor)
        total_time_s += len_m / eff_speed

        if road_name not in seen_roads:
            seen_roads.add(road_name)
            tag = " [Elevated]" if int(edge.get("is_elevated", 0)) == 1 else f" (Risk {risk_score:.0f}/100)"
            turn_hints.append(f"Via {road_name}{tag}")

        if eff_hazard > max_screen_risk or severity in ("deep", "critical"):
            mid_lat = (float(g.nodes[u]["y"]) + float(g.nodes[v]["y"])) / 2.0
            mid_lng = (float(g.nodes[u]["x"]) + float(g.nodes[v]["x"])) / 2.0
            msg = (
                f"Exposure {eff_hazard:.0f} exceeds {vehicle_profile['label']} screening limit ({max_screen_risk:.0f})"
                if eff_hazard > max_screen_risk
                else f"Elevated hazard ({risk_score:.0f}/100) — cautious speed"
            )
            warnings.append(
                {
                    "segmentName": road_name,
                    "riskScore": round(risk_score, 1),
                    "evidenceStatus": ev_status,
                    "depthCm": round(depth_cm, 1),
                    "severity": severity,
                    "lat": round(mid_lat, 6),
                    "lng": round(mid_lng, 6),
                    "message": msg,
                }
            )

    avg_risk = round(weighted_risk_sum / max(1.0, total_dist_m), 1)
    avg_depth = round(weighted_depth_sum / max(1.0, total_dist_m), 1)
    return {
        "found": True,
        "strategy": strategy,
        "distanceKm": round(total_dist_m / 1000.0, 2),
        "etaMinutes": max(2, int(round(total_time_s / 60.0))),
        "maxRiskScore": round(max_risk, 1),
        "avgRiskScore": avg_risk,
        "highHazardSegments": high_hazard_count,
        "uncertainDrainageSegments": uncertain_drainage_count,
        "corroboratedSegments": corroborated_count,
        "meetsScreeningCriteria": high_hazard_count == 0,
        "maxEncounteredDepthCm": round(max_depth, 1),
        "avgDepthCm": avg_depth,
        "impassableSegments": high_hazard_count,
        "geometry": {
            "type": "LineString",
            "coordinates": coords,
        },
        "warnings": warnings[:8],
        "turnHints": turn_hints[:7],
    }


def compute_vehicle_safe_and_standard_routes(
    g: nx.DiGraph,
    hydro_map: dict[tuple[str, str], dict[str, Any]],
    *,
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    vehicle_type: str,
) -> dict[str, Any]:
    vehicle_profile = VEHICLE_THRESHOLDS.get(vehicle_type, VEHICLE_THRESHOLDS["sedan"])
    max_screen_risk = float(vehicle_profile["max_screening_risk"])
    caution_risk = float(vehicle_profile["caution_risk"])
    max_safe_cm = float(vehicle_profile["max_safe_cm"])
    base_speed_mps = (float(vehicle_profile["speed_kmh"]) * 1000.0) / 3600.0

    src, origin_snap_m = find_nearest_node_with_distance(g, origin_lat, origin_lng)
    dst, dest_snap_m = find_nearest_node_with_distance(g, dest_lat, dest_lng)

    def heuristic(n1: str, n2: str) -> float:
        d = haversine_m(float(g.nodes[n1]["y"]), float(g.nodes[n1]["x"]), float(g.nodes[n2]["y"]), float(g.nodes[n2]["x"]))
        return d / (base_speed_mps * 1.4)

    def standard_weight(u: str, v: str, edge: dict[str, Any]) -> float:
        len_m = float(edge.get("length_m", 300.0))
        hw = str(edge.get("highway", "primary"))
        hw_mult = 1.35 if hw in ("motorway", "trunk") else (1.1 if hw == "primary" else 0.9)
        return len_m / (base_speed_mps * hw_mult)

    # 1. Standard shortest/fastest baseline route (ignores waterlogging & hazard)
    std_path = nx.astar_path(g, src, dst, heuristic=heuristic, weight=standard_weight)
    standard_route = _path_to_geometry_and_stats(g, std_path, hydro_map, vehicle_profile, "shortest_standard")

    # 2. Lower estimated hazard-exposure route
    lower_hazard_edges = [
        (u, v) for u, v in g.edges() if compute_edge_hazard_cost(g[u][v], hydro_map[(u, v)]) <= max_screen_risk
    ]
    passable_graph = g.edge_subgraph(lower_hazard_edges)

    def hazard_weight(u: str, v: str, edge: dict[str, Any]) -> float:
        base_t = standard_weight(u, v, edge)
        eff_hazard = compute_edge_hazard_cost(edge, hydro_map[(u, v)])
        if eff_hazard > max_screen_risk:
            return base_t * 250.0 + (eff_hazard - max_screen_risk) * 1500.0
        if eff_hazard > caution_risk:
            ratio = eff_hazard / max(1.0, max_screen_risk)
            return base_t * (1.0 + 3.2 * (ratio ** 2))
        if int(edge.get("is_elevated", 0)) == 1:
            return base_t * 0.90
        return base_t

    strategy = "lower_hazard_exposure"
    try:
        if src in passable_graph and dst in passable_graph:
            safe_path = nx.astar_path(passable_graph, src, dst, heuristic=heuristic, weight=hazard_weight)
        else:
            raise nx.NetworkXNoPath()
    except (nx.NetworkXNoPath, nx.NodeNotFound):
        strategy = "conservative_fallback"
        safe_path = nx.astar_path(g, src, dst, heuristic=heuristic, weight=hazard_weight)

    safe_route = _path_to_geometry_and_stats(g, safe_path, hydro_map, vehicle_profile, strategy)

    if safe_route["geometry"]["coordinates"]:
        safe_route["geometry"]["coordinates"].insert(0, [round(origin_lng, 6), round(origin_lat, 6)])
        safe_route["geometry"]["coordinates"].append([round(dest_lng, 6), round(dest_lat, 6)])
    if standard_route["geometry"]["coordinates"]:
        standard_route["geometry"]["coordinates"].insert(0, [round(origin_lng, 6), round(origin_lat, 6)])
        standard_route["geometry"]["coordinates"].append([round(dest_lng, 6), round(dest_lat, 6)])

    detour_km = round(max(0.0, safe_route["distanceKm"] - standard_route["distanceKm"]), 2)
    detour_mins = max(0, safe_route["etaMinutes"] - standard_route["etaMinutes"])
    avoided_hazard = max(0, standard_route["highHazardSegments"] - safe_route["highHazardSegments"])
    risk_reduction = round(max(0.0, standard_route["maxRiskScore"] - safe_route["maxRiskScore"]), 1)
    depth_reduction = round(max(0.0, standard_route["maxEncounteredDepthCm"] - safe_route["maxEncounteredDepthCm"]), 1)

    assumptions = [
        f"{vehicle_profile['label']} conservative screening ceiling: Hazard Exposure <= {max_screen_risk:.0f}/100 (~{max_safe_cm:.0f} cm proxy).",
        "Missing local stormwater drain data adds an explicit +8.0 hazard uncertainty penalty (never treated as dry/safe).",
        "Lower estimated hazard exposure only — NOT an absolute guarantee of road passability; local tertiary lanes are not in the primary OSM backbone.",
    ]
    if origin_snap_m > 350 or dest_snap_m > 350:
        assumptions.append(
            f"Snapped to primary/trunk road graph (origin {origin_snap_m:.0f}m, destination {dest_snap_m:.0f}m)."
        )

    return {
        "vehicleType": vehicle_type,
        "vehicleScreeningMaxRisk": max_screen_risk,
        "vehicleMaxSafeDepthCm": max_safe_cm,
        "originSnapMeters": origin_snap_m,
        "destSnapMeters": dest_snap_m,
        "screeningAssumptions": assumptions,
        "safeRoute": safe_route,
        "standardRoute": standard_route,
        "comparison": {
            "detourExtraKm": detour_km,
            "detourExtraMins": detour_mins,
            "avoidedHighHazardSegments": avoided_hazard,
            "riskReductionScore": risk_reduction,
            "depthReductionCm": depth_reduction,
        },
    }
