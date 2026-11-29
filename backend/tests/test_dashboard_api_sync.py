from __future__ import annotations

from app.main import app
from app.services.routing import project_point_utm43n


def test_item12_scenario_parameters_propagate_uniformly(isolated_client):
    """Storm Simulator duration + intervention parameters propagate cleanly across telemetry, grid, explain, and compare."""
    q_baseline = "rainfall_mm_hr=95&rainfall_duration_hours=2&tide_height_m=4.6&drainage_efficiency_pct=65&drain_intervention_boost_pct=0&offline_mode=true"
    q_boosted = "rainfall_mm_hr=95&rainfall_duration_hours=6&tide_height_m=4.6&drainage_efficiency_pct=65&drain_intervention_boost_pct=30&offline_mode=true"

    t_base = isolated_client.get(f"/api/telemetry?{q_baseline}").json()
    t_boost = isolated_client.get(f"/api/telemetry?{q_boosted}").json()
    assert t_boost["rainfall6hMm"] > t_base["rainfall6hMm"]
    assert t_boost["drainageEfficiencyPct"] == 95.0

    # Grid & explain consume the exact same parameters deterministically
    g_resp = isolated_client.get(f"/api/risk-grid?{q_boosted}").json()
    e_resp = isolated_client.get(f"/api/explain?lat=19.0076&lng=72.8424&{q_boosted}").json()
    assert e_resp["modelVersion"] == g_resp["modelVersion"]
    assert e_resp["dataFreshness"] == "simulated"

    # AdminWhatIfComparePanel uses matching field names and scenario scaling
    cmp_resp = isolated_client.post(
        "/api/scenarios/compare",
        json={
            "rainfallMmHr": 95,
            "rainfallDurationHours": 6,
            "tideHeightM": 4.6,
            "drainageEfficiencyPct": 65,
            "drainInterventionBoostPct": 30,
            "offlineMode": True,
        },
    )
    assert cmp_resp.status_code == 200
    assert cmp_resp.json()["telemetry"]["drainageEfficiencyPct"] == 95.0


def test_explain_supports_exact_edge_id_disambiguation_on_stacked_corridors(isolated_client):
    """Passing edge_id selects the exact clicked segment even when bridge deck and surface share coordinates."""
    g = app.state.road_graph
    deck_edge = None
    surface_edge = None
    for u, v, d in g.edges(data=True):
        sc = str(d.get("structure_class", ""))
        if sc == "bridge_deck" and deck_edge is None:
            deck_edge = (u, v, d)
        elif sc == "surface" and surface_edge is None:
            surface_edge = (u, v, d)
        if deck_edge and surface_edge:
            break

    assert deck_edge is not None and surface_edge is not None
    u, v, d = deck_edge
    mid_lat = (float(g.nodes[u]["y"]) + float(g.nodes[v]["y"])) / 2.0
    mid_lng = (float(g.nodes[u]["x"]) + float(g.nodes[v]["x"])) / 2.0
    exp_deck = isolated_client.get(
        f"/api/explain?lat={mid_lat}&lng={mid_lng}&edge_id={d['edge_id']}&offline_mode=true"
    ).json()
    assert exp_deck["edgeId"] == d["edge_id"]
    assert exp_deck["structureClass"] == "bridge_deck"


def test_utm_43n_geodesic_distance_accuracy():
    # ~1 km north along 72.84E in Mumbai
    d_m = project_point_utm43n(19.0000, 72.8400).distance(project_point_utm43n(19.0090, 72.8400))
    assert 990.0 <= d_m <= 1005.0
