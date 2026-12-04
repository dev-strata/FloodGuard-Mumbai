from __future__ import annotations

import json
import math
from typing import Any

import networkx as nx
from pyproj import Transformer
from shapely.geometry import LineString, Point

from app.config import VEHICLE_THRESHOLDS
from app.services.hydrology import haversine_m

# Greater Mumbai metric projection: WGS84 UTM Zone 43N
_TO_UTM43N = Transformer.from_crs("EPSG:4326", "EPSG:32643", always_xy=True)

MAX_COVERAGE_SNAP_METERS = 2500.0
MAX_EDGE_SPEED_MULT = 1.40  # Strict upper bound >= max tier hw_mult (1.35) so A* is provably admissible & consistent


def project_point_utm43n(lat: float, lng: float) -> Point:
    x, y = _TO_UTM43N.transform(lng, lat)
    return Point(x, y)


def edge_linestring_utm43n(g: nx.DiGraph | nx.MultiDiGraph, u: str, v: str, edge: dict[str, Any]) -> LineString:
    raw = edge.get("coords_json", "[]")
    coords = json.loads(raw) if isinstance(raw, str) else raw
    if not coords or len(coords) < 2:
        coords = [
            [float(g.nodes[u]["x"]), float(g.nodes[u]["y"])],
            [float(g.nodes[v]["x"]), float(g.nodes[v]["y"])],
        ]
    pts = [_TO_UTM43N.transform(float(lng), float(lat)) for lng, lat in coords]
    return LineString(pts)


def find_nearest_edge(
    g: nx.DiGraph | nx.MultiDiGraph,
    lat: float,
    lng: float,
    *,
    edge_id: str | None = None,
) -> tuple[str | None, str | None, Any, dict[str, Any] | None, float]:
    """
    Find exact edge by edge_id when supplied, otherwise find nearest road-segment
    polyline in metric UTM Zone 43N (`EPSG:32643`) rather than edge midpoint.
    Returns (u, v, key, edge_data, distance_m).
    """
    is_multi = isinstance(g, nx.MultiDiGraph)
    edge_iter = g.edges(keys=True, data=True) if is_multi else ((u, v, 0, d) for u, v, d in g.edges(data=True))

    if edge_id:
        for u, v, k, data in edge_iter:
            if str(data.get("edge_id", f"{u}__{v}")) == edge_id:
                pt = project_point_utm43n(lat, lng)
                line = edge_linestring_utm43n(g, u, v, data)
                return u, v, k, data, round(float(pt.distance(line)), 1)

    pt = project_point_utm43n(lat, lng)
    best: tuple[str | None, str | None, Any, dict[str, Any] | None, float] = (None, None, None, None, float("inf"))
    edge_iter = g.edges(keys=True, data=True) if is_multi else ((u, v, 0, d) for u, v, d in g.edges(data=True))
    for u, v, k, data in edge_iter:
        line = edge_linestring_utm43n(g, u, v, data)
        dist = float(pt.distance(line))
        if dist < best[4]:
            best = (u, v, k, data, dist)

    return best[0], best[1], best[2], best[3], round(best[4], 1)


def find_nearest_node_with_distance(g: nx.DiGraph | nx.MultiDiGraph, lat: float, lng: float) -> tuple[str, float]:
    best_id = None
    best_dist = float("inf")
    pt = project_point_utm43n(lat, lng)
    for nid, data in g.nodes(data=True):
        nx_m, ny_m = _TO_UTM43N.transform(float(data["x"]), float(data["y"]))
        d = math.hypot(pt.x - nx_m, pt.y - ny_m)
        if d < best_dist:
            best_dist = d
            best_id = str(nid)
    if best_id is None:
        raise ValueError("Road graph is empty")
    return best_id, round(best_dist, 1)


def find_nearest_node(g: nx.DiGraph | nx.MultiDiGraph, lat: float, lng: float) -> str:
    nid, _ = find_nearest_node_with_distance(g, lat, lng)
    return nid


def compute_edge_hazard_cost(
    edge: dict[str, Any],
    hydro: dict[str, Any],
    *,
    allow_simulated: bool = False,
) -> float:
    """
    Compute routing optimisation `effectiveExposureCost` (distinct from 0-100 `riskScore`).
    Enforces hard exclusion ceiling (150.0) on verified closures/blocking incidents,
    strong hazard penalties for verified/corroborated flood hazards, and conservative
    risk bumps for unverified reports/unknown drainage without treating unverified
    observations as hard road closures.
    """
    if hydro.get("is_hard_blocked"):
        return 150.0

    base_risk = float(hydro.get("risk_score", 0.0))
    ev_status = str(hydro.get("evidence_status", "predicted_risk"))
    freshness = str(hydro.get("data_freshness", "live"))
    drain_known = bool(hydro.get("drainage_capacity_known", hydro.get("drainage_data_known", False)))
    s_class = str(hydro.get("structure_class", edge.get("structure_class", "unclassified")))
    if s_class == "unclassified" and int(edge.get("is_elevated", 0)) == 1:
        s_class = "bridge_deck"
    hand_m = float(hydro.get("hand_proxy_m", hydro.get("hand_m", edge.get("hand_proxy_m", edge.get("hand_m", 3.0)))))

    evidence_mult = {
        "verified": 1.35,
        "corroborated": 1.24,
        "reported": 1.08,
        "predicted_risk": 1.00,
    }.get(ev_status, 1.00)

    if allow_simulated and hydro.get("is_simulated_correlation"):
        evidence_mult = max(evidence_mult, 1.20)

    uncertainty_add = 0.0
    if not drain_known and s_class != "bridge_deck":
        uncertainty_add += 8.0
    if freshness in ("stale", "offline", "unavailable", "invalid_timestamp"):
        uncertainty_add += 6.0
    if s_class in ("tunnel", "underpass"):
        uncertainty_add += 10.0
    elif s_class == "bridge_approach":
        uncertainty_add += 4.0
    elif s_class == "unclassified":
        uncertainty_add += 5.0
    if s_class != "bridge_deck" and hand_m < 2.0 and base_risk >= 25.0:
        uncertainty_add += 5.0

    # Verified flood hazards and corroborated reports raise exposure explicitly even in light rain
    if hydro.get("verified_hazards"):
        uncertainty_add += 26.0
    if hydro.get("corroborated_reports"):
        uncertainty_add += 14.0
    if hydro.get("incident_warnings"):
        uncertainty_add += 12.0
    if hydro.get("report_warnings"):
        uncertainty_add += 6.0
    if hydro.get("ambiguous_closures_nearby") and s_class != "bridge_deck":
        uncertainty_add += 16.0

    if s_class == "bridge_deck":
        deck_extra = 22.0 if hydro.get("verified_hazards") else 0.0
        return round(min(150.0, max(0.0, min(40.0, base_risk * 1.05 + (4.0 if freshness in ("stale", "offline", "unavailable") else 0.0)) + deck_extra)), 1)
    return round(min(150.0, base_risk * evidence_mult + uncertainty_add), 1)


def _select_best_parallel_edge(
    g: nx.DiGraph | nx.MultiDiGraph,
    u: str,
    v: str,
    hydro_map: dict[Any, dict[str, Any]],
    *,
    prefer_low_hazard: bool,
    allow_simulated: bool,
) -> tuple[Any, dict[str, Any], dict[str, Any]]:
    if not isinstance(g, nx.MultiDiGraph):
        return 0, g[u][v], hydro_map[(u, v)]
    best = None
    best_score = float("inf")
    for k, edata in g[u][v].items():
        h = hydro_map[(u, v, k)]
        score = (
            compute_edge_hazard_cost(edata, h, allow_simulated=allow_simulated) * 1000.0 + float(edata.get("length_m", 300.0))
            if prefer_low_hazard
            else float(edata.get("length_m", 300.0))
        )
        if score < best_score:
            best_score = score
            best = (k, edata, h)
    assert best is not None
    return best


def _path_to_geometry_and_stats(
    g: nx.DiGraph | nx.MultiDiGraph,
    path: list[str],
    hydro_map: dict[Any, dict[str, Any]],
    vehicle_profile: dict[str, Any],
    strategy: str,
    *,
    prefer_low_hazard: bool,
    allow_simulated: bool,
) -> dict[str, Any]:
    max_screen_risk = float(vehicle_profile["max_screening_risk"])
    base_speed_mps = (float(vehicle_profile["speed_kmh"]) * 1000.0) / 3600.0

    coords: list[list[float]] = []
    total_dist_m = 0.0
    total_time_s = 0.0
    max_risk = 0.0
    weighted_risk_sum = 0.0
    max_exposure = 0.0
    weighted_exposure_sum = 0.0
    high_hazard_count = 0
    blocked_segments_count = 0
    uncertain_drainage_count = 0
    stale_data_count = 0
    corroborated_count = 0
    warnings: list[dict[str, Any]] = []
    excluded_reasons: list[str] = []
    turn_hints: list[str] = []
    seen_roads: set[str] = set()

    for i in range(len(path) - 1):
        u, v = path[i], path[i + 1]
        _k, edge, hydro = _select_best_parallel_edge(
            g, u, v, hydro_map, prefer_low_hazard=prefer_low_hazard, allow_simulated=allow_simulated
        )
        eff_hazard = compute_edge_hazard_cost(edge, hydro, allow_simulated=allow_simulated)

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
        risk_score = min(100.0, max(0.0, float(hydro.get("risk_score", 0.0))))
        severity = str(hydro.get("severity", "safe"))
        ev_status = str(hydro.get("evidence_status", "predicted_risk"))
        freshness = str(hydro.get("data_freshness", "live"))
        road_name = str(edge.get("name", "Mumbai Road"))
        s_class = str(hydro.get("structure_class", edge.get("structure_class", "unclassified")))

        total_dist_m += len_m
        max_risk = max(max_risk, risk_score)
        weighted_risk_sum += risk_score * len_m
        max_exposure = max(max_exposure, eff_hazard)
        weighted_exposure_sum += eff_hazard * len_m

        if not bool(hydro.get("drainage_capacity_known", False)):
            uncertain_drainage_count += 1
        if freshness in ("stale", "offline", "unavailable", "invalid_timestamp"):
            stale_data_count += 1
        if ev_status in ("corroborated", "verified"):
            corroborated_count += 1
        if hydro.get("is_hard_blocked"):
            blocked_segments_count += 1
            for br in hydro.get("block_reasons", []):
                if br not in excluded_reasons:
                    excluded_reasons.append(br)

        if hydro.get("is_hard_blocked") or eff_hazard > max_screen_risk:
            high_hazard_count += 1
            speed_factor = 0.22
        elif eff_hazard >= 45.0:
            speed_factor = 0.50
        elif eff_hazard >= 25.0:
            speed_factor = 0.75
        else:
            speed_factor = 1.0

        hw = str(edge.get("highway", "primary"))
        hw_mult = 1.35 if hw in ("motorway", "trunk") else (1.1 if hw in ("primary", "primary_link", "trunk_link") else 0.9)
        eff_speed = max(1.2, base_speed_mps * hw_mult * speed_factor)
        total_time_s += len_m / eff_speed

        if road_name not in seen_roads:
            seen_roads.add(road_name)
            tag = (
                " [Bridge Deck]"
                if s_class == "bridge_deck"
                else f" (Risk {risk_score:.0f}/100)"
            )
            turn_hints.append(f"Via {road_name}{tag}")

        seg_notes = (
            list(hydro.get("block_reasons", []))
            + list(hydro.get("verified_hazards", []))
            + list(hydro.get("corroborated_reports", []))
            + list(hydro.get("incident_warnings", []))
            + list(hydro.get("report_warnings", []))
            + [a.get("reason", "Ambiguous closure near corridor") for a in hydro.get("ambiguous_closures_nearby", [])]
        )
        if hydro.get("is_hard_blocked") or eff_hazard > max_screen_risk or severity in ("deep", "critical") or seg_notes:
            mid_lat = (float(g.nodes[u]["y"]) + float(g.nodes[v]["y"])) / 2.0
            mid_lng = (float(g.nodes[u]["x"]) + float(g.nodes[v]["x"])) / 2.0
            if hydro.get("is_hard_blocked"):
                msg = "; ".join(hydro.get("block_reasons", ["Verified road closure / blocking incident"]))
            elif seg_notes:
                msg = "; ".join(seg_notes[:2])
            elif eff_hazard > max_screen_risk:
                msg = f"Exposure cost {eff_hazard:.0f} exceeds {vehicle_profile['label']} screening ceiling ({max_screen_risk:.0f})"
            else:
                msg = f"Elevated risk ({risk_score:.0f}/100) — cautious speed"
            warnings.append(
                {
                    "segmentName": road_name,
                    "riskScore": round(risk_score, 1),
                    "effectiveExposureCost": round(eff_hazard, 1),
                    "evidenceStatus": ev_status,
                    "severity": severity,
                    "lat": round(mid_lat, 6),
                    "lng": round(mid_lng, 6),
                    "message": msg,
                }
            )

    avg_risk = round(weighted_risk_sum / max(1.0, total_dist_m), 1)
    avg_exposure = round(weighted_exposure_sum / max(1.0, total_dist_m), 1)
    safety_screened = prefer_low_hazard and blocked_segments_count == 0 and high_hazard_count == 0
    return {
        "found": True,
        "strategy": strategy,
        "safetyScreened": safety_screened,
        "unscreenedWarning": (
            None
            if safety_screened
            else "Not safety-screened — closures or hazards may make this route unsafe."
        ),
        "distanceKm": round(total_dist_m / 1000.0, 2),
        "etaMinutes": max(2, int(round(total_time_s / 60.0))),
        "maxRiskScore": round(max_risk, 1),
        "avgRiskScore": avg_risk,
        "maxExposureCost": round(max_exposure, 1),
        "avgExposureCost": avg_exposure,
        "highHazardSegments": high_hazard_count,
        "blockedSegmentsCount": blocked_segments_count,
        "uncertainDrainageSegments": uncertain_drainage_count,
        "unknownSegments": uncertain_drainage_count + stale_data_count,
        "staleDataSegments": stale_data_count,
        "corroboratedSegments": corroborated_count,
        "meetsScreeningCriteria": safety_screened,
        "geometry": {
            "type": "LineString",
            "coordinates": coords,
        },
        "warnings": warnings[:10],
        "turnHints": turn_hints[:7],
    }


def compute_vehicle_safe_and_standard_routes(
    g: nx.DiGraph | nx.MultiDiGraph,
    hydro_map: dict[Any, dict[str, Any]],
    *,
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    vehicle_type: str,
    allow_simulated: bool = False,
) -> dict[str, Any]:
    vehicle_profile = VEHICLE_THRESHOLDS.get(vehicle_type, VEHICLE_THRESHOLDS["sedan"])
    max_screen_risk = float(vehicle_profile["max_screening_risk"])
    caution_risk = float(vehicle_profile["caution_risk"])
    base_speed_mps = (float(vehicle_profile["speed_kmh"]) * 1000.0) / 3600.0

    src, origin_snap_m = find_nearest_node_with_distance(g, origin_lat, origin_lng)
    dst, dest_snap_m = find_nearest_node_with_distance(g, dest_lat, dest_lng)

    def _disconnected_response(reason: str) -> dict[str, Any]:
        return {
            "coverageSupported": False,
            "safeRouteFound": False,
            "noSafeRouteReason": reason,
            "unsupportedReason": reason,
            "vehicleType": vehicle_type,
            "vehicleScreeningMaxRisk": max_screen_risk,
            "originSnapMeters": origin_snap_m,
            "destSnapMeters": dest_snap_m,
            "isSimulated": allow_simulated,
            "excludedBlockedSegments": [],
            "excludedBlockedCount": 0,
            "routeLimitations": [
                "No connected route could be established across covered arterial OSM segments; no route fabricated.",
                "Local residential streets and live traffic speeds are not included in the arterial graph.",
            ],
            "screeningAssumptions": [
                "No connected route could be established across covered OSM arterial segments; no route fabricated."
            ],
            "safeRoute": None,
            "standardRoute": None,
            "comparison": {
                "detourExtraKm": 0.0,
                "detourExtraMins": 0,
                "avoidedHighHazardSegments": 0,
                "avoidedBlockedSegments": 0,
                "riskScoreReduction": 0.0,
                "exposureCostReduction": 0.0,
            },
        }

    if src is None or dst is None or origin_snap_m > MAX_COVERAGE_SNAP_METERS or dest_snap_m > MAX_COVERAGE_SNAP_METERS:
        return _disconnected_response(
            f"Requested coordinate lies outside covered Mumbai road-graph range "
            f"(origin snap {origin_snap_m:.0f}m, dest snap {dest_snap_m:.0f}m; max allowed {MAX_COVERAGE_SNAP_METERS:.0f}m)."
        )

    def heuristic(n1: str, n2: str) -> float:
        # Strictly admissible & consistent: geodesic_m / (base_speed_mps * MAX_EDGE_SPEED_MULT)
        # where every edge weight >= geodesic_m / (base_speed_mps * 1.35) >= geodesic_m / (base_speed_mps * 1.40)
        d = haversine_m(float(g.nodes[n1]["y"]), float(g.nodes[n1]["x"]), float(g.nodes[n2]["y"]), float(g.nodes[n2]["x"]))
        return d / (base_speed_mps * MAX_EDGE_SPEED_MULT)

    def _edge_standard_time(u: str, v: str, edge: dict[str, Any]) -> float:
        geo_m = haversine_m(float(g.nodes[u]["y"]), float(g.nodes[u]["x"]), float(g.nodes[v]["y"]), float(g.nodes[v]["x"]))
        len_m = max(geo_m, float(edge.get("length_m", 300.0)))
        hw = str(edge.get("highway", "primary"))
        hw_mult = 1.35 if hw in ("motorway", "trunk") else (1.1 if hw in ("primary", "primary_link", "trunk_link") else 0.9)
        return len_m / (base_speed_mps * hw_mult)

    def standard_weight(u: str, v: str, attr: dict[str, Any]) -> float:
        if isinstance(g, nx.MultiDiGraph):
            return min(_edge_standard_time(u, v, ed) for ed in attr.values())
        return _edge_standard_time(u, v, attr)

    try:
        std_path = nx.astar_path(g, src, dst, heuristic=heuristic, weight=standard_weight)
    except (nx.NetworkXNoPath, nx.NodeNotFound):
        return _disconnected_response(
            "Selected origin and destination lie on disconnected components of the arterial screening graph."
        )
    standard_route = _path_to_geometry_and_stats(
        g, std_path, hydro_map, vehicle_profile, "shortest_standard",
        prefer_low_hazard=False, allow_simulated=allow_simulated,
    )

    is_multi = isinstance(g, nx.MultiDiGraph)
    excluded_blocked: list[dict[str, Any]] = []
    if is_multi:
        all_iter = g.edges(keys=True, data=True)
    else:
        all_iter = ((u, v, 0, ed) for u, v, ed in g.edges(data=True))

    lower_hazard_edges = []
    for u, v, k, ed in all_iter:
        hkey = (u, v, k) if is_multi else (u, v)
        hydro = hydro_map[hkey]
        if hydro.get("is_hard_blocked"):
            mid_lat = (float(g.nodes[u]["y"]) + float(g.nodes[v]["y"])) / 2.0
            mid_lng = (float(g.nodes[u]["x"]) + float(g.nodes[v]["x"])) / 2.0
            excluded_blocked.append(
                {
                    "edgeId": str(ed.get("edge_id", f"{u}__{v}")),
                    "segmentName": str(ed.get("name", "Mumbai Road")),
                    "reason": "; ".join(hydro.get("block_reasons", ["Verified closure"])),
                    "evidenceStatus": str(hydro.get("evidence_status", "verified")),
                    "lat": round(mid_lat, 6),
                    "lng": round(mid_lng, 6),
                }
            )
            continue
        if compute_edge_hazard_cost(ed, hydro, allow_simulated=allow_simulated) <= max_screen_risk:
            lower_hazard_edges.append((u, v, k) if is_multi else (u, v))

    passable_graph = g.edge_subgraph(lower_hazard_edges)

    def _edge_hazard_time(u: str, v: str, k: Any, ed: dict[str, Any]) -> float:
        base_t = _edge_standard_time(u, v, ed)
        h_key = (u, v, k) if is_multi else (u, v)
        eff_hazard = compute_edge_hazard_cost(ed, hydro_map[h_key], allow_simulated=allow_simulated)
        if eff_hazard > caution_risk:
            ratio = eff_hazard / max(1.0, max_screen_risk)
            return base_t * (1.0 + 3.2 * (ratio ** 2))
        s_class = str(ed.get("structure_class", "unclassified"))
        if s_class == "bridge_deck":
            return base_t
        return base_t * 1.08

    def hazard_weight(u: str, v: str, attr: dict[str, Any]) -> float:
        if is_multi:
            return min(_edge_hazard_time(u, v, k, ed) for k, ed in attr.items())
        return _edge_hazard_time(u, v, 0, attr)

    safe_route: dict[str, Any] | None = None
    no_safe_route_reason: str | None = None
    try:
        if src in passable_graph and dst in passable_graph:
            safe_path = nx.astar_path(passable_graph, src, dst, heuristic=heuristic, weight=hazard_weight)
            safe_route = _path_to_geometry_and_stats(
                g, safe_path, hydro_map, vehicle_profile, "lower_risk_candidate_route",
                prefer_low_hazard=True, allow_simulated=allow_simulated,
            )
        else:
            raise nx.NetworkXNoPath()
    except (nx.NetworkXNoPath, nx.NodeNotFound):
        safe_route = None
        no_safe_route_reason = "No safe route found with currently available road information."

    if safe_route and safe_route["geometry"]["coordinates"]:
        safe_route["geometry"]["coordinates"].insert(0, [round(origin_lng, 6), round(origin_lat, 6)])
        safe_route["geometry"]["coordinates"].append([round(dest_lng, 6), round(dest_lat, 6)])
    if standard_route["geometry"]["coordinates"]:
        standard_route["geometry"]["coordinates"].insert(0, [round(origin_lng, 6), round(origin_lat, 6)])
        standard_route["geometry"]["coordinates"].append([round(dest_lng, 6), round(dest_lat, 6)])

    # Explicitly tag unscreened standard route whenever closures or high hazards exist
    standard_route["safetyScreened"] = False
    standard_route["unscreenedWarning"] = "Not safety-screened — closures or hazards may make this route unsafe."

    if safe_route is not None:
        detour_km = round(max(0.0, safe_route["distanceKm"] - standard_route["distanceKm"]), 2)
        detour_mins = max(0, safe_route["etaMinutes"] - standard_route["etaMinutes"])
        avoided_hazard = max(0, standard_route["highHazardSegments"] - safe_route["highHazardSegments"])
        avoided_blocked = max(0, standard_route["blockedSegmentsCount"] - safe_route["blockedSegmentsCount"])
        risk_reduction = round(max(0.0, standard_route["maxRiskScore"] - safe_route["maxRiskScore"]), 1)
        exposure_reduction = round(max(0.0, standard_route["maxExposureCost"] - safe_route["maxExposureCost"]), 1)
    else:
        detour_km = 0.0
        detour_mins = 0
        avoided_hazard = 0
        avoided_blocked = 0
        risk_reduction = 0.0
        exposure_reduction = 0.0

    route_limitations = [
        f"{vehicle_profile['label']} screening ceiling: Effective Exposure Cost <= {max_screen_risk:.0f} (distinct from 0-100 riskScore).",
        "Arterial OSM backbone only (1,183 nodes / 1,968 edges) — residential side streets and live traffic speeds are not modelled.",
        "Missing local SWD drainage capacity adds +8.0 exposure margin and never marks a road verified safe.",
        "Operator-verified road closures and severe verified blocking incidents are strictly excluded from safe routing.",
    ]
    ambiguous_seen: dict[str, dict[str, Any]] = {}
    for h in hydro_map.values():
        for amb in h.get("ambiguous_closures_nearby", []):
            key_a = str(amb.get("id") or amb.get("label") or f"{amb.get('lat')},{amb.get('lng')}")
            ambiguous_seen.setdefault(key_a, amb)
    ambiguous_closures = list(ambiguous_seen.values())
    if ambiguous_closures:
        route_limitations.append(
            f"{len(ambiguous_closures)} verified closure/subway alert(s) could not be mapped unambiguously to a single arterial OSM edge; nearby ground corridors carry caution penalties and manual verification is advised."
        )
    if any(
        "live_weather_precipitation_unavailable" in (h.get("missing_inputs") or [])
        or h.get("data_freshness") in ("stale", "unavailable", "invalid_timestamp")
        for h in hydro_map.values()
    ):
        route_limitations.append(
            "Weather forcing unavailable or stale — non-bridge corridors retain conservative terrain uncertainty and must not be assumed dry."
        )
    if origin_snap_m > 350 or dest_snap_m > 350:
        route_limitations.append(
            f"Snapped to mapped OSM road backbone (origin {origin_snap_m:.0f}m, destination {dest_snap_m:.0f}m in UTM 43N)."
        )

    return {
        "coverageSupported": True,
        "safeRouteFound": safe_route is not None,
        "noSafeRouteReason": no_safe_route_reason,
        "vehicleType": vehicle_type,
        "vehicleScreeningMaxRisk": max_screen_risk,
        "originSnapMeters": origin_snap_m,
        "destSnapMeters": dest_snap_m,
        "isSimulated": allow_simulated,
        "excludedBlockedSegments": excluded_blocked[:25],
        "excludedBlockedCount": len(excluded_blocked),
        "ambiguousClosures": ambiguous_closures[:25],
        "routeLimitations": route_limitations,
        "screeningAssumptions": route_limitations,
        "safeRoute": safe_route,
        "standardRoute": standard_route,
        "comparison": {
            "detourExtraKm": detour_km,
            "detourExtraMins": detour_mins,
            "avoidedHighHazardSegments": avoided_hazard,
            "avoidedBlockedSegments": avoided_blocked,
            "riskScoreReduction": risk_reduction,
            "exposureCostReduction": exposure_reduction,
        },
    }
