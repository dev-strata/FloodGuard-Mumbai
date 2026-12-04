from __future__ import annotations

import pytest

from app.services.hydrology import MODEL_VERSION, compute_segment_risk


def test_risk_v21_monotonicity_and_dry_weather_bound():
    base_kwargs = dict(
        elevation_m=3.0,
        slope_pct=0.8,
        hand_proxy_m=2.5,
        dist_to_drainage_m=900.0,
        imperviousness_proxy_pct=75.0,
        is_coastal_ward=True,
        drainage_capacity_known=False,
        near_mapped_pumping_station=True,
        rainfall_1h_mm=20.0,
        rainfall_6h_mm=40.0,
        rainfall_24h_mm=0.0,
        forecast_next_6h_mm=0.0,
        tide_height_m=3.2,
        drainage_efficiency_pct=80.0,
        data_freshness="live",
        is_weather_fallback=False,
    )

    # 1. Strictly monotonic rainfall progression from dry to extreme monsoon
    r_vals = [0.0, 0.001, 0.1, 1.0, 5.0, 20.0, 85.0]
    scores = [
        compute_segment_risk(**{**base_kwargs, "rainfall_1h_mm": r, "rainfall_6h_mm": r * 2.0})["risk_score"]
        for r in r_vals
    ]
    assert scores[0] <= 8.0, f"Dry weather score too high: {scores[0]}"
    assert all(scores[i] < scores[i + 1] for i in range(len(scores) - 1)), f"Non-monotonic rainfall scores: {scores}"

    # Verify worst dry coastal terrain remains bounded <= 28
    dry_extreme_terrain = compute_segment_risk(
        elevation_m=0.5,
        slope_pct=0.0,
        hand_proxy_m=0.2,
        imperviousness_proxy_pct=100.0,
        rainfall_1h_mm=0.0,
        rainfall_6h_mm=0.0,
        tide_height_m=4.9,
        drainage_efficiency_pct=40.0,
    )
    assert dry_extreme_terrain["risk_score"] <= 8.0

    # 2. Lower HAND proxy strictly increases riskScore under active rain
    high_hand = compute_segment_risk(**{**base_kwargs, "hand_proxy_m": 7.5})
    low_hand = compute_segment_risk(**{**base_kwargs, "hand_proxy_m": 0.6})
    assert low_hand["risk_score"] > high_hand["risk_score"]

    # 3. Higher imperviousness strictly increases riskScore under active rain
    green_zone = compute_segment_risk(**{**base_kwargs, "imperviousness_proxy_pct": 42.0})
    dense_urban = compute_segment_risk(**{**base_kwargs, "imperviousness_proxy_pct": 92.0})
    assert dense_urban["risk_score"] > green_zone["risk_score"]

    # 4. Bridge deck sheds runoff; underpass amplifies hazard vs surface
    surface_heavy = compute_segment_risk(**{**base_kwargs, "rainfall_1h_mm": 90.0, "hand_proxy_m": 1.0, "structure_class": "surface"})
    deck_heavy = compute_segment_risk(**{**base_kwargs, "rainfall_1h_mm": 90.0, "hand_proxy_m": 1.0, "structure_class": "bridge_deck"})
    underpass_heavy = compute_segment_risk(**{**base_kwargs, "rainfall_1h_mm": 90.0, "hand_proxy_m": 1.0, "structure_class": "underpass"})
    assert deck_heavy["risk_score"] < surface_heavy["risk_score"] < underpass_heavy["risk_score"]


def test_data_quality_decoupled_from_score_and_non_finite_rejected():
    common = dict(
        elevation_m=3.2,
        slope_pct=0.9,
        hand_proxy_m=2.0,
        imperviousness_proxy_pct=85.0,
        rainfall_1h_mm=50.0,
        rainfall_6h_mm=90.0,
        rainfall_24h_mm=140.0,
        forecast_next_6h_mm=60.0,
        tide_height_m=4.6,
        drainage_efficiency_pct=75.0,
    )

    known_drain = compute_segment_risk(
        **common,
        structure_class="surface",
        citizen_report_evidence_status="verified",
        drainage_capacity_known=True,
        data_freshness="live",
        is_weather_fallback=False,
    )
    unknown_drain = compute_segment_risk(
        **common,
        structure_class="surface",
        citizen_report_evidence_status="verified",
        drainage_capacity_known=False,
        data_freshness="live",
        is_weather_fallback=False,
    )

    assert unknown_drain["risk_score"] == known_drain["risk_score"]  # Score strictly decoupled from missingness
    assert known_drain["data_quality_level"] == "medium"
    assert len(unknown_drain["missing_inputs"]) == len(known_drain["missing_inputs"]) + 1
    assert "local_swd_drainage_capacity" in unknown_drain["missing_inputs"]
    assert "local_swd_drainage_capacity" not in known_drain["missing_inputs"]
    assert "depth_cm" not in unknown_drain
    assert "drainage_recovery_mins" not in unknown_drain

    fallback_run = compute_segment_risk(**common, drainage_capacity_known=False, data_freshness="offline", is_weather_fallback=True)
    assert fallback_run["data_quality_level"] == "low"
    assert "fresh_weather_model_fetch" in fallback_run["missing_inputs"]

    with pytest.raises(ValueError):
        compute_segment_risk(**{**common, "rainfall_1h_mm": float("nan")})


def test_risk_api_model_version_provenance_and_explainability(isolated_client):
    assert MODEL_VERSION == "v2.1-heuristic"
    grid = isolated_client.get("/api/risk-grid?offline_mode=true")
    assert grid.status_code == 200
    gdata = grid.json()
    assert gdata["modelVersion"] == "v2.1-heuristic"
    assert gdata["summary"]["uncertainDrainageSegments"] > 0
    feat_props = gdata["features"][0]["properties"]
    for key in (
        "edgeId",
        "structureClass",
        "riskScore",
        "riskCategory",
        "dataQualityLevel",
        "missingInputs",
        "modelVersion",
        "predictionTime",
        "forecastHorizon",
        "dataFreshness",
        "handProxyM",
        "slopePct",
        "imperviousnessProxyPct",
        "drainageCapacityKnown",
        "nearMappedPumpingStation",
    ):
        assert key in feat_props
    assert "depthCm" not in feat_props
    assert "drainageRecoveryMins" not in feat_props

    hotspots = isolated_client.get("/api/hotspots?offline_mode=true")
    assert hotspots.status_code == 200
    top_spot = hotspots.json()["hotspots"][0]
    assert top_spot["modelVersion"] == "v2.1-heuristic"
    assert 0 <= top_spot["riskScore"] <= 100
    assert "depthCm" not in top_spot

    explain = isolated_client.get("/api/explain?lat=19.0076&lng=72.8424&offline_mode=true")
    assert explain.status_code == 200
    edata = explain.json()
    assert edata["modelVersion"] == "v2.1-heuristic"
    assert edata["dataFreshness"] == "simulated"
    assert edata["telemetry"]["provenance"]["isDemo"] is True
    assert edata["dataQualityLevel"] == "low"
    assert "depthCm" not in edata
    assert len(edata["factors"]) >= 4

    manifest = isolated_client.get("/api/geospatial-manifest")
    assert manifest.status_code == 200
    mdata = manifest.json()
    assert len(mdata["datasets"]) >= 4
    assert mdata["crs"] == "EPSG:4326"
    assert mdata["metricCrs"] == "EPSG:32643"


def test_risk_grid_scenarios_boundaries_and_concurrent_requests(isolated_client):
    import concurrent.futures

    # Invalid boundary inputs must be rejected with 422 instead of silently clamping nonsense or NaN
    assert isolated_client.get("/api/risk-grid?rainfall_mm_hr=-10").status_code == 422
    assert isolated_client.get("/api/risk-grid?rainfall_mm_hr=999").status_code == 422
    assert isolated_client.get("/api/risk-grid?tide_height_m=9.5").status_code == 422
    assert isolated_client.get("/api/risk-grid?drainage_efficiency_pct=5").status_code == 422
    assert isolated_client.get("/api/explain?lat=NaN&lng=72.84").status_code == 422

    # Scenario monotonicity across zero, moderate, high rainfall, duration & drainage efficiency
    dry = isolated_client.get(
        "/api/risk-grid?offline_mode=true&rainfall_mm_hr=0&rainfall_duration_hours=1&tide_height_m=2.0&drainage_efficiency_pct=90"
    ).json()
    mod = isolated_client.get(
        "/api/risk-grid?offline_mode=true&rainfall_mm_hr=45&rainfall_duration_hours=3&tide_height_m=3.5&drainage_efficiency_pct=75"
    ).json()
    heavy = isolated_client.get(
        "/api/risk-grid?offline_mode=true&rainfall_mm_hr=120&rainfall_duration_hours=6&tide_height_m=4.8&drainage_efficiency_pct=50"
    ).json()
    assert dry["telemetry"]["provenance"]["status"] == "simulated"
    assert dry["summary"]["avgRiskScore"] < mod["summary"]["avgRiskScore"] < heavy["summary"]["avgRiskScore"]

    # Concurrent safe reads under synthetic scenario parameters
    def _hit_grid(rain: float) -> tuple[int, float]:
        r = isolated_client.get(f"/api/risk-grid?offline_mode=true&rainfall_mm_hr={rain}")
        return r.status_code, r.json()["summary"]["avgRiskScore"]

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(_hit_grid, [0.0, 25.0, 50.0, 75.0, 100.0, 125.0]))
    assert all(code == 200 and 0.0 <= score <= 100.0 for code, score in results)
