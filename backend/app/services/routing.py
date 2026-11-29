from __future__ import annotations

import json
import math
from typing import Any

import networkx as nx

from app.config import VEHICLE_THRESHOLDS
from app.services.hydrology import haversine_m


def find_nearest_node(g: nx.DiGraph, lat: float, lng: float) -> str:
    best_id = None
    best_dist = float("inf")
    for nid, data in g.nodes(data=True):
        d = haversine_m(lat, lng, float(data["y"]), float(data["x"]))
        if d < best_dist:
            best_dist = d
            best_id = str(nid)
    if best_id is None:
        raise ValueError("Road graph is empty")
    return best_id


def _path_to_geometry_and_stats(
    g: nx.DiGraph,
    path: list[str],
    hydro_map: dict[tuple[str, str], dict[str, Any]],
    vehicle_profile: dict[str, Any],
    strategy: str,
) -> dict[str, Any]:
    max_safe = float(vehicle_profile["max_safe_cm"])
    base_speed_mps = (float(vehicle_profile["speed_kmh"]) * 1000.0) / 3600.0

    coords: list[list[float]] = []
    total_dist_m = 0.0
    total_time_s = 0.0
    max_depth = 0.0
    weighted_depth_sum = 0.0
    impassable_count = 0
    warnings: list[dict[str, Any]] = []
    turn_hints: list[str] = []
    seen_roads: set[str] = set()

    for i in range(len(path) - 1):
        u, v = path[i], path[i + 1]
        edge = g[u][v]
        hydro = hydro_map[(u, v)]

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
        depth_cm = float(hydro["depth_cm"])
        severity = hydro["severity"]
        road_name = str(edge.get("name", "Mumbai Road"))

        total_dist_m += len_m
        max_depth = max(max_depth, depth_cm)
        weighted_depth_sum += depth_cm * len_m

        # Effective travel speed drops sharply in deeper water
        if depth_cm > max_safe:
            impassable_count += 1
            speed_factor = 0.18
        elif depth_cm >= 20:
            speed_factor = 0.45
        elif depth_cm >= 10:
            speed_factor = 0.72
        else:
            speed_factor = 1.0

        # Highway boost for motorways/flyovers
        hw = str(edge.get("highway", "primary"))
        hw_mult = 1.35 if hw in ("motorway", "trunk") else (1.1 if hw == "primary" else 0.9)
        eff_speed = max(1.2, base_speed_mps * hw_mult * speed_factor)
        total_time_s += len_m / eff_speed

        if road_name not in seen_roads:
            seen_roads.add(road_name)
            tag = " [Elevated/Dry]" if int(edge.get("is_elevated", 0)) == 1 else f" ({depth_cm:.0f} cm)"
            turn_hints.append(f"Via {road_name}{tag}")

        if depth_cm > max_safe or severity in ("deep", "critical"):
            mid_lat = (float(g.nodes[u]["y"]) + float(g.nodes[v]["y"])) / 2.0
            mid_lng = (float(g.nodes[u]["x"]) + float(g.nodes[v]["x"])) / 2.0
            msg = (
                f"Exceeds {vehicle_profile['label']} clearance ({max_safe:.0f} cm)"
                if depth_cm > max_safe
                else f"Heavy waterlogging ({depth_cm:.0f} cm) — slow speed"
            )
            warnings.append(
                {
                    "segmentName": road_name,
                    "depthCm": round(depth_cm, 1),
                    "severity": severity,
                    "lat": round(mid_lat, 6),
                    "lng": round(mid_lng, 6),
                    "message": msg,
                }
            )

    avg_depth = round(weighted_depth_sum / max(1.0, total_dist_m), 1)
    return {
        "found": True,
        "strategy": strategy,
        "distanceKm": round(total_dist_m / 1000.0, 2),
        "etaMinutes": max(2, int(round(total_time_s / 60.0))),
        "maxEncounteredDepthCm": round(max_depth, 1),
        "avgDepthCm": avg_depth,
        "impassableSegments": impassable_count,
        "isSafeForVehicle": impassable_count == 0,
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
    max_safe = float(vehicle_profile["max_safe_cm"])
    caution_cm = float(vehicle_profile["caution_cm"])
    base_speed_mps = (float(vehicle_profile["speed_kmh"]) * 1000.0) / 3600.0

    src = find_nearest_node(g, origin_lat, origin_lng)
    dst = find_nearest_node(g, dest_lat, dest_lng)

    def heuristic(n1: str, n2: str) -> float:
        d = haversine_m(float(g.nodes[n1]["y"]), float(g.nodes[n1]["x"]), float(g.nodes[n2]["y"]), float(g.nodes[n2]["x"]))
        return d / (base_speed_mps * 1.4)

    def standard_weight(u: str, v: str, edge: dict[str, Any]) -> float:
        len_m = float(edge.get("length_m", 300.0))
        hw = str(edge.get("highway", "primary"))
        hw_mult = 1.35 if hw in ("motorway", "trunk") else (1.1 if hw == "primary" else 0.9)
        return len_m / (base_speed_mps * hw_mult)

    # 1. Standard shortest/fastest route (ignores flooding)
    std_path = nx.astar_path(g, src, dst, heuristic=heuristic, weight=standard_weight)
    standard_route = _path_to_geometry_and_stats(g, std_path, hydro_map, vehicle_profile, "shortest_standard")

    # 2. Vehicle-clearance-aware safe route
    # Build passable edge view first
    passable_edges = [
        (u, v) for u, v in g.edges() if float(hydro_map[(u, v)]["depth_cm"]) <= max_safe
    ]
    passable_graph = g.edge_subgraph(passable_edges)

    def safe_weight(u: str, v: str, edge: dict[str, Any]) -> float:
        base_t = standard_weight(u, v, edge)
        depth = float(hydro_map[(u, v)]["depth_cm"])
        if depth > max_safe:
            # Used only in fallback mode if completely landlocked
            return base_t * 250.0 + (depth - max_safe) * 1500.0
        if depth > caution_cm:
            ratio = depth / max(1.0, max_safe)
            return base_t * (1.0 + 2.8 * (ratio ** 2))
        if int(edge.get("is_elevated", 0)) == 1:
            return base_t * 0.92
        return base_t

    safe_strategy = "safe_clearance"
    try:
        if src in passable_graph and dst in passable_graph:
            safe_path = nx.astar_path(passable_graph, src, dst, heuristic=heuristic, weight=safe_weight)
        else:
            raise nx.NetworkXNoPath()
    except (nx.NetworkXNoPath, nx.NodeNotFound):
        safe_strategy = "passable_fallback"
        safe_path = nx.astar_path(g, src, dst, heuristic=heuristic, weight=safe_weight)

    safe_route = _path_to_geometry_and_stats(g, safe_path, hydro_map, vehicle_profile, safe_strategy)

    # Prepend/append exact user origin/dest coordinates if slightly offset from snapped nodes
    if safe_route["geometry"]["coordinates"]:
        safe_route["geometry"]["coordinates"].insert(0, [round(origin_lng, 6), round(origin_lat, 6)])
        safe_route["geometry"]["coordinates"].append([round(dest_lng, 6), round(dest_lat, 6)])
    if standard_route["geometry"]["coordinates"]:
        standard_route["geometry"]["coordinates"].insert(0, [round(origin_lng, 6), round(origin_lat, 6)])
        standard_route["geometry"]["coordinates"].append([round(dest_lng, 6), round(dest_lat, 6)])

    detour_km = round(max(0.0, safe_route["distanceKm"] - standard_route["distanceKm"]), 2)
    detour_mins = max(0, safe_route["etaMinutes"] - standard_route["etaMinutes"])
    avoided_critical = max(0, standard_route["impassableSegments"] - safe_route["impassableSegments"])
    depth_reduction = round(max(0.0, standard_route["maxEncounteredDepthCm"] - safe_route["maxEncounteredDepthCm"]), 1)

    return {
        "vehicleType": vehicle_type,
        "vehicleMaxSafeDepthCm": max_safe,
        "safeRoute": safe_route,
        "standardRoute": standard_route,
        "comparison": {
            "detourExtraKm": detour_km,
            "detourExtraMins": detour_mins,
            "avoidedCriticalSegments": avoided_critical,
            "depthReductionCm": depth_reduction,
        },
    }
