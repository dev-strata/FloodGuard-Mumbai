from __future__ import annotations

import networkx as nx

from app.config import VEHICLE_THRESHOLDS, settings
from app.main import app
from app.services.hydrology import compute_segment_risk, haversine_m
from app.services.routing import (
    MAX_COVERAGE_SNAP_METERS,
    MAX_EDGE_SPEED_MULT,
    compute_edge_hazard_cost,
    compute_vehicle_safe_and_standard_routes,
    find_nearest_node,
)
from app.services.sensors import sensor_store


def test_evidence_state_vs_operational_status_and_distinct_corroboration(isolated_client):
    sensor_store._client = None
    sensor_store._memory_sensors = []

    r1 = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "ev-single-1",
            "lat": 19.0706,
            "lng": 72.8369,
            "locationName": "Khar Subway West",
            "hazardType": "subway_flood",
            "reportedDepthCm": 35,
            "description": "First report",
        },
    )
    assert r1.status_code == 200
    d1 = r1.json()["report"]
    assert d1["evidenceStatus"] == "reported"
    assert d1["operationalStatus"] == "active"
    assert d1["verified"] is False

    # Same clientReportId retry NEVER upgrades to corroborated
    r1_dup = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "ev-single-1",
            "lat": 19.0706,
            "lng": 72.8369,
            "locationName": "Khar Subway West",
            "hazardType": "subway_flood",
            "reportedDepthCm": 35,
            "description": "First report",
        },
    )
    assert r1_dup.status_code == 200
    assert r1_dup.json()["deduplicated"] is True
    assert r1_dup.json()["report"]["evidenceStatus"] == "reported"

    # Second distinct report nearby (>75m, <600m) upgrades both to 'corroborated'
    r2 = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "ev-peer-2",
            "lat": 19.0725,
            "lng": 72.8375,
            "locationName": "Khar Subway East",
            "hazardType": "subway_flood",
            "reportedDepthCm": 40,
            "description": "Independent second witness",
        },
    )
    assert r2.status_code == 200
    d2 = r2.json()["report"]
    assert d2["evidenceStatus"] == "corroborated"
    assert "Multi-report corroboration: 2 separate submissions" in (d2["corroborationReason"] or "")

    unauth = isolated_client.post(
        f"/api/reports/{d2['id']}/transition",
        json={"targetStatus": "verified", "operatorNotes": "Traffic unit confirmed"},
    )
    assert unauth.status_code == 401

    ver = isolated_client.post(
        f"/api/reports/{d2['id']}/transition",
        headers={"X-Operator-Token": settings.operator_passcode},
        json={"targetStatus": "verified", "operatorNotes": "Ward control confirmed"},
    )
    assert ver.status_code == 200
    assert ver.json()["report"]["evidenceStatus"] == "verified"
    assert ver.json()["report"]["verified"] is True

    # Resolving sets operationalStatus='resolved' without erasing evidenceStatus='verified'
    res = isolated_client.post(
        f"/api/reports/{d2['id']}/transition",
        headers={"X-Operator-Token": settings.operator_passcode},
        json={"targetStatus": "resolved", "operatorNotes": "Dewatered and reopened"},
    )
    assert res.status_code == 200
    assert res.json()["report"]["evidenceStatus"] == "verified"
    assert res.json()["report"]["operationalStatus"] == "resolved"
    assert res.json()["report"]["resolvedAt"] is not None


def test_simulated_sensor_never_mutates_citizen_evidence(isolated_client):
    sensor_store._client = None
    sensor_store._memory_sensors = []

    rep = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "worli-cit-isolated-1",
            "lat": 19.0120,
            "lng": 72.8160,
            "locationName": "Worli Sea Face Approach",
            "hazardType": "waterlogging",
            "reportedDepthCm": 38,
            "description": "Water rising",
        },
    )
    assert rep.status_code == 200
    rep_id = rep.json()["report"]["id"]
    assert rep.json()["report"]["evidenceStatus"] == "reported"

    ing = isolated_client.post(
        "/api/sensors/ingest",
        headers={"X-Operator-Token": settings.operator_passcode},
        json={
            "deviceId": "SIM-WORLI-01",
            "locationName": "Worli Outfall Sump (Simulated)",
            "lat": 19.0120,
            "lng": 72.8160,
            "depthCm": 45.0,
            "thresholdCm": 25.0,
        },
    )
    assert ing.status_code == 200
    assert ing.json()["sensor"]["isSimulated"] is True
    assert ing.json()["corroboratedReportIds"] == []

    admin_reps = isolated_client.get(
        "/api/reports/admin", headers={"X-Operator-Token": settings.operator_passcode}
    ).json()
    target_rep = next(r for r in admin_reps["reports"] if r["id"] == rep_id)
    assert target_rep["evidenceStatus"] == "reported"
    assert any(
        c["classification"] == "SIMULATED_SCENARIO_CORRELATION" and c["reportId"] == rep_id
        for c in admin_reps["simulatedCorrelations"]
    )

    exp_sim = isolated_client.get("/api/explain?lat=19.0120&lng=72.8160&offline_mode=true&include_simulated=true")
    assert exp_sim.status_code == 200
    assert exp_sim.json()["isSimulatedCorrelation"] is True
    assert exp_sim.json()["simulatedClassification"] == "SIMULATED_SCENARIO_CORRELATION"

    # Live routing excludes simulated sensors when allowSimulated=False
    route_live = isolated_client.post(
        "/api/route",
        json={
            "originLat": 18.9398,
            "originLng": 72.8355,
            "destLat": 19.0510,
            "destLng": 72.8291,
            "vehicleType": "sedan",
            "offlineMode": False,
            "allowSimulated": False,
        },
    )
    assert route_live.status_code == 200
    assert route_live.json()["isSimulated"] is False

    # Clearing simulated sensors leaves zero residual correlation
    cleared = isolated_client.delete("/api/sensors", headers={"X-Operator-Token": settings.operator_passcode})
    assert cleared.status_code == 200
    exp_after = isolated_client.get("/api/explain?lat=19.0120&lng=72.8160&offline_mode=true&include_simulated=true")
    assert exp_after.json()["isSimulatedCorrelation"] is False


def test_astar_admissible_consistent_dijkstra_equivalence_and_bounds(isolated_client):
    """Prove A* heuristic is consistent across all GraphML edges and matches Dijkstra optimality."""
    g = app.state.road_graph
    is_multi = isinstance(g, nx.MultiDiGraph)
    hydro_map = {}
    for edge_tuple in (g.edges(keys=True, data=True) if is_multi else g.edges(data=True)):
        if is_multi:
            u, v, k, d = edge_tuple
            hkey = (u, v, k)
        else:
            u, v, d = edge_tuple
            hkey = (u, v)
        hydro_map[hkey] = compute_segment_risk(
            elevation_m=float(d.get("elevation_m", 4.0)),
            slope_pct=float(d.get("slope_pct", 1.0)),
            hand_proxy_m=float(d.get("hand_proxy_m", 2.0)),
            imperviousness_proxy_pct=float(d.get("imperviousness_proxy_pct", 80.0)),
            drainage_capacity_known=False,
            structure_class=str(d.get("structure_class", "surface")),
            rainfall_1h_mm=70.0,
            tide_height_m=4.6,
        )

    base_speed_mps = (float(VEHICLE_THRESHOLDS["sedan"]["speed_kmh"]) * 1000.0) / 3600.0
    max_speed_bound = base_speed_mps * MAX_EDGE_SPEED_MULT

    def _hw_mult(ed: dict) -> float:
        hw = str(ed.get("highway", "primary"))
        return 1.35 if hw in ("motorway", "trunk") else (1.1 if hw in ("primary", "primary_link", "trunk_link") else 0.9)

    for edge_tuple in (g.edges(keys=True, data=True) if is_multi else g.edges(data=True)):
        if is_multi:
            u, v, k, d = edge_tuple
        else:
            u, v, d = edge_tuple
        u_n, v_n = g.nodes[u], g.nodes[v]
        chord_m = haversine_m(float(u_n["y"]), float(u_n["x"]), float(v_n["y"]), float(v_n["x"]))
        length_m = max(float(d.get("length_m", chord_m)), chord_m)
        base_t = length_m / (base_speed_mps * _hw_mult(d))
        min_step = chord_m / max_speed_bound
        assert base_t + 1e-6 >= min_step, f"Base travel time violates heuristic bound on {u}->{v}"

    # Verify A* path length equals exact Dijkstra path length
    src = find_nearest_node(g, 18.9398, 72.8355)
    dst = find_nearest_node(g, 19.0510, 72.8291)

    def _std_weight(u: str, v: str, attr: dict) -> float:
        def _t(ed: dict) -> float:
            gm = haversine_m(float(g.nodes[u]["y"]), float(g.nodes[u]["x"]), float(g.nodes[v]["y"]), float(g.nodes[v]["x"]))
            return max(gm, float(ed.get("length_m", 300.0))) / (base_speed_mps * _hw_mult(ed))
        if is_multi:
            return min(_t(ed) for ed in attr.values())
        return _t(attr)

    def _h(n1: str, n2: str) -> float:
        return haversine_m(float(g.nodes[n1]["y"]), float(g.nodes[n1]["x"]), float(g.nodes[n2]["y"]), float(g.nodes[n2]["x"])) / max_speed_bound

    dijkstra_cost = nx.dijkstra_path_length(g, src, dst, weight=_std_weight)
    astar_cost = nx.astar_path_length(g, src, dst, heuristic=_h, weight=_std_weight)
    assert abs(astar_cost - dijkstra_cost) <= 1e-6

    # Out-of-coverage guard (> 2500m) returns structured unsupported response instead of fabricating route
    ooc = compute_vehicle_safe_and_standard_routes(
        g,
        hydro_map,
        origin_lat=19.9000,
        origin_lng=73.9000,
        dest_lat=19.0510,
        dest_lng=72.8291,
        vehicle_type="sedan",
    )
    assert ooc["coverageSupported"] is False
    assert ooc["safeRoute"] is None
    assert str(int(MAX_COVERAGE_SNAP_METERS)) in ooc["unsupportedReason"]


def test_hazard_routing_diverges_and_separates_risk_from_exposure_cost(isolated_client):
    g = app.state.road_graph
    origin = (18.9398, 72.8355)
    dest = (19.0510, 72.8291)

    is_multi = isinstance(g, nx.MultiDiGraph)
    low_hydro = {}
    for edge_tuple in (g.edges(keys=True, data=True) if is_multi else g.edges(data=True)):
        if is_multi:
            u, v, k, d = edge_tuple
            hkey = (u, v, k)
        else:
            u, v, d = edge_tuple
            hkey = (u, v)
        res = compute_segment_risk(
            elevation_m=8.0,
            slope_pct=1.5,
            hand_proxy_m=6.0,
            imperviousness_proxy_pct=70.0,
            drainage_capacity_known=True,
            is_elevated=bool(int(d.get("is_elevated", 0))),
            rainfall_1h_mm=5.0,
            tide_height_m=2.5,
        )
        res["evidence_status"] = "predicted_risk"
        res["is_simulated_correlation"] = False
        low_hydro[hkey] = res

    baseline = compute_vehicle_safe_and_standard_routes(
        g,
        low_hydro,
        origin_lat=origin[0],
        origin_lng=origin[1],
        dest_lat=dest[0],
        dest_lng=dest[1],
        vehicle_type="sedan",
    )
    std_coords = baseline["standardRoute"]["geometry"]["coordinates"]
    mid_pt = std_coords[len(std_coords) // 2]

    for edge_tuple in (g.edges(keys=True, data=True) if is_multi else g.edges(data=True)):
        if is_multi:
            u, v, k, d = edge_tuple
            hkey = (u, v, k)
        else:
            u, v, d = edge_tuple
            hkey = (u, v)
        u_n, v_n = g.nodes[u], g.nodes[v]
        mlat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mlng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        if abs(mlat - mid_pt[1]) < 0.012 and abs(mlng - mid_pt[0]) < 0.012 and int(d.get("is_elevated", 0)) == 0:
            low_hydro[hkey]["risk_score"] = 90.0
            low_hydro[hkey]["risk_category"] = "severe"
            low_hydro[hkey]["severity"] = "critical"
            low_hydro[hkey]["evidence_status"] = "verified"

    rerouted = compute_vehicle_safe_and_standard_routes(
        g,
        low_hydro,
        origin_lat=origin[0],
        origin_lng=origin[1],
        dest_lat=dest[0],
        dest_lng=dest[1],
        vehicle_type="sedan",
    )
    assert rerouted["safeRoute"]["strategy"] == "lower_risk_candidate_route"
    assert rerouted["standardRoute"]["maxRiskScore"] <= 100.0
    assert rerouted["standardRoute"]["maxRiskScore"] > rerouted["safeRoute"]["maxRiskScore"]
    assert rerouted["standardRoute"]["maxExposureCost"] > rerouted["safeRoute"]["maxExposureCost"]
    assert rerouted["comparison"]["riskScoreReduction"] > 0
    assert rerouted["comparison"]["exposureCostReduction"] > 0
    assert "depthReductionCm" not in rerouted["comparison"]


def test_missing_drainage_increases_exposure_cost():
    edge = {"is_elevated": 0, "hand_proxy_m": 2.5, "structure_class": "surface"}
    hydro_known = {
        "risk_score": 20.0,
        "evidence_status": "predicted_risk",
        "data_freshness": "live",
        "drainage_capacity_known": True,
        "hand_proxy_m": 2.5,
        "structure_class": "surface",
    }
    hydro_missing = dict(hydro_known, drainage_capacity_known=False)
    assert compute_edge_hazard_cost(edge, hydro_missing) > compute_edge_hazard_cost(edge, hydro_known)


def test_resolve_corridor_evidence_distinguishes_unknown_depth_from_zero():
    from app.services.verification import resolve_corridor_evidence

    ev_unknown = resolve_corridor_evidence(
        19.0178,
        72.8478,
        [
            {
                "id": "r-unk",
                "lat": 19.0178,
                "lng": 72.8478,
                "evidenceStatus": "reported",
                "operationalStatus": "active",
                "depthUnknown": True,
                "reportedDepthCm": None,
            }
        ],
        [],
    )
    assert ev_unknown["evidence_status"] == "reported"
    assert ev_unknown["citizen_reported_depth_cm"] is None

    ev_zero = resolve_corridor_evidence(
        19.0178,
        72.8478,
        [
            {
                "id": "r-zero",
                "lat": 19.0178,
                "lng": 72.8478,
                "evidenceStatus": "reported",
                "operationalStatus": "active",
                "depthUnknown": False,
                "reportedDepthCm": 0.0,
            }
        ],
        [],
    )
    assert ev_zero["citizen_reported_depth_cm"] == 0.0


def test_routing_disconnected_graph_and_vehicle_profiles():
    dg = nx.MultiDiGraph()
    dg.add_node("A", x=72.8400, y=19.0100)
    dg.add_node("B", x=72.8430, y=19.0120)
    dg.add_node("ISOLATED_SRC", x=72.8500, y=19.0200)
    dg.add_node("ISOLATED_DST", x=72.8550, y=19.0250)
    dg.add_edge("A", "B", key=0, length_m=400.0, highway="primary", structure_class="surface", name="Test Road")
    dg.add_edge("ISOLATED_SRC", "ISOLATED_DST", key=0, length_m=600.0, highway="primary", structure_class="surface", name="Island Road")

    hydro_map = {}
    for u, v, k, ed in dg.edges(keys=True, data=True):
        hydro_map[(u, v, k)] = {
            "risk_score": 25.0,
            "risk_category": "moderate",
            "severity": "caution",
            "evidence_status": "predicted_risk",
            "data_freshness": "live",
            "drainage_capacity_known": False,
            "structure_class": ed["structure_class"],
            "hand_proxy_m": 2.0,
            "is_simulated_correlation": False,
        }

    # Disconnected components MUST degrade gracefully to coverageSupported=False (never crash with NetworkXNoPath)
    disconn = compute_vehicle_safe_and_standard_routes(
        dg,
        hydro_map,
        origin_lat=19.0100,
        origin_lng=72.8400,
        dest_lat=19.0250,
        dest_lng=72.8550,
        vehicle_type="ambulance",
    )
    assert disconn["coverageSupported"] is False
    assert disconn["safeRoute"] is None
    assert disconn["standardRoute"] is None

    # Vehicle profiles must produce distinct ETA / screening thresholds cleanly
    ped = compute_vehicle_safe_and_standard_routes(
        dg, hydro_map, origin_lat=19.0100, origin_lng=72.8400, dest_lat=19.0120, dest_lng=72.8430, vehicle_type="pedestrian"
    )
    suv = compute_vehicle_safe_and_standard_routes(
        dg, hydro_map, origin_lat=19.0100, origin_lng=72.8400, dest_lat=19.0120, dest_lng=72.8430, vehicle_type="suv"
    )
    assert ped["coverageSupported"] is True
    assert ped["vehicleScreeningMaxRisk"] < suv["vehicleScreeningMaxRisk"]
    assert ped["standardRoute"]["etaMinutes"] >= suv["standardRoute"]["etaMinutes"]
