from __future__ import annotations

from app.config import settings
from app.main import app
from app.services.hydrology import compute_segment_risk
from app.services.routing import compute_edge_hazard_cost, compute_vehicle_safe_and_standard_routes
from app.services.sensors import sensor_store
from app.services.supabase_db import report_store


def test_evidence_state_transitions_and_multi_report_corroboration(isolated_client):
    sensor_store._client = None
    sensor_store._memory_sensors = []

    # 1. Single citizen report stays strictly 'reported' (not verified)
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
    assert d1["verified"] is False

    # 2. Second independent report nearby (>75m away so not spam, <600m so corroborating) upgrades both to 'corroborated'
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
    assert "independent nearby citizen reports" in (d2["corroborationReason"] or "")

    # 3. Operator transition requires auth; valid token transitions to 'verified' then 'resolved'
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
    assert ver.json()["report"]["verifiedAt"] is not None

    res = isolated_client.post(
        f"/api/reports/{d2['id']}/transition",
        headers={"X-Operator-Token": settings.operator_passcode},
        json={"targetStatus": "resolved", "operatorNotes": "Dewatered and reopened"},
    )
    assert res.status_code == 200
    assert res.json()["report"]["evidenceStatus"] == "resolved"
    assert res.json()["report"]["resolvedAt"] is not None


def test_simulated_sensor_isolation_and_corroboration(isolated_client):
    sensor_store._client = None
    sensor_store._memory_sensors = []

    # First file a citizen report at Milan Subway (low-HAND corridor)
    rep = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "milan-cit-1",
            "lat": 19.0837,
            "lng": 72.8407,
            "locationName": "Milan Subway West Entry",
            "hazardType": "subway_flood",
            "reportedDepthCm": 38,
            "description": "Water rising",
        },
    )
    assert rep.status_code == 200
    rep_id = rep.json()["report"]["id"]
    # Note: seed Milan report is near Milan Subway; check sensor ingestion explicitly stays isSimulated=True
    unauth_sensor = isolated_client.post(
        "/api/sensors/ingest",
        json={
            "deviceId": "SIM-MILAN-01",
            "locationName": "Milan Subway Sump",
            "lat": 19.0837,
            "lng": 72.8407,
            "depthCm": 45.0,
            "thresholdCm": 25.0,
        },
    )
    assert unauth_sensor.status_code == 401

    ing = isolated_client.post(
        "/api/sensors/ingest",
        headers={"X-Operator-Token": settings.operator_passcode},
        json={
            "deviceId": "SIM-MILAN-01",
            "locationName": "Milan Subway Sump",
            "lat": 19.0837,
            "lng": 72.8407,
            "depthCm": 45.0,
            "thresholdCm": 25.0,
        },
    )
    assert ing.status_code == 200
    s_data = ing.json()["sensor"]
    assert s_data["isSimulated"] is True
    assert s_data["source"] == "simulated_virtual_sensor"
    assert s_data["label"] == "Simulated Sensor"
    assert s_data["thresholdExceeded"] is True

    # Verify explain separates predicted risk & flags simulated sensor
    exp = isolated_client.get("/api/explain?lat=19.0837&lng=72.8407&offline_mode=true")
    assert exp.status_code == 200
    assert exp.json()["isSimulatedEvidence"] is True

    # Ensure simulated sensor did not pollute citizen report count
    sensors_list = isolated_client.get("/api/sensors").json()
    assert sensors_list["isSimulatedOnly"] is True
    assert sensors_list["count"] == 1
    assert any(r["id"] == rep_id for r in report_store.list_active_reports())


def test_hazard_routing_diverges_around_hazardous_corridor(isolated_client):
    # Build a synthetic hydro_map on the live Mumbai graph where shortest route's middle edge
    # is deliberately pushed into severe verified hazard while an alternate corridor stays low-risk
    g = app.state.road_graph
    # Pick a clean origin -> dest pair in South/Central Mumbai
    origin = (18.9398, 72.8355)  # CSMT
    dest = (19.0510, 72.8291)    # Lilavati / Bandra

    low_hydro = {
        (u, v): compute_segment_risk(
            elevation_m=8.0,
            slope_pct=1.5,
            hand_m=6.0,
            impervious_pct=70.0,
            drainage_data_known=True,
            is_elevated=bool(int(d.get("is_elevated", 0))),
            rainfall_1h_mm=5.0,
            tide_height_m=2.5,
        )
        for u, v, d in g.edges(data=True)
    }
    for k in low_hydro:
        low_hydro[k]["evidence_status"] = "predicted_risk"
        low_hydro[k]["is_simulated_evidence"] = False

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
    assert len(std_coords) >= 4

    # Now mark the midpoint road segment of the baseline shortest path as verified severe hazard!
    mid_pt = std_coords[len(std_coords) // 2]
    for u, v, d in g.edges(data=True):
        u_n, v_n = g.nodes[u], g.nodes[v]
        mlat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mlng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        if abs(mlat - mid_pt[1]) < 0.012 and abs(mlng - mid_pt[0]) < 0.012 and int(d.get("is_elevated", 0)) == 0:
            low_hydro[(u, v)]["risk_score"] = 90.0
            low_hydro[(u, v)]["risk_category"] = "severe"
            low_hydro[(u, v)]["severity"] = "critical"
            low_hydro[(u, v)]["evidence_status"] = "verified"

    rerouted = compute_vehicle_safe_and_standard_routes(
        g,
        low_hydro,
        origin_lat=origin[0],
        origin_lng=origin[1],
        dest_lat=dest[0],
        dest_lng=dest[1],
        vehicle_type="sedan",
    )
    assert rerouted["safeRoute"]["strategy"] == "lower_hazard_exposure"
    assert rerouted["standardRoute"]["maxRiskScore"] > rerouted["safeRoute"]["maxRiskScore"]
    assert rerouted["comparison"]["riskReductionScore"] > 0
    assert rerouted["originSnapMeters"] >= 0
    assert rerouted["destSnapMeters"] >= 0
    assert len(rerouted["screeningAssumptions"]) >= 3


def test_missing_drainage_never_scored_as_zero_hazard():
    edge = {"is_elevated": 0, "hand_m": 2.5}
    hydro_known = {
        "risk_score": 20.0,
        "evidence_status": "predicted_risk",
        "data_freshness": "live",
        "drainage_data_known": True,
        "hand_m": 2.5,
    }
    hydro_missing = dict(hydro_known, drainage_data_known=False)
    assert compute_edge_hazard_cost(edge, hydro_missing) > compute_edge_hazard_cost(edge, hydro_known)
