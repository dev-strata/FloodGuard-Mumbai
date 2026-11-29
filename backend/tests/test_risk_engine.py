from __future__ import annotations

from app.services.hydrology import MODEL_VERSION, compute_segment_risk


def test_risk_monotonicity_across_rain_hand_and_imperviousness():
    base_kwargs = dict(
        elevation_m=3.0,
        slope_pct=0.8,
        hand_m=2.5,
        dist_to_drainage_m=900.0,
        impervious_pct=75.0,
        is_coastal_ward=True,
        drainage_data_known=True,
        rainfall_1h_mm=20.0,
        rainfall_6h_mm=40.0,
        rainfall_24h_mm=80.0,
        forecast_next_6h_mm=30.0,
        tide_height_m=3.2,
        drainage_efficiency_pct=80.0,
        data_freshness="live",
        is_weather_fallback=False,
    )

    # 1. Higher rainfall strictly increases riskScore
    low_rain = compute_segment_risk(**{**base_kwargs, "rainfall_1h_mm": 10.0, "rainfall_6h_mm": 15.0})
    high_rain = compute_segment_risk(**{**base_kwargs, "rainfall_1h_mm": 85.0, "rainfall_6h_mm": 140.0})
    assert high_rain["risk_score"] > low_rain["risk_score"]

    # 2. Lower HAND (closer to drainage elevation) strictly increases riskScore
    high_hand = compute_segment_risk(**{**base_kwargs, "hand_m": 7.5})
    low_hand = compute_segment_risk(**{**base_kwargs, "hand_m": 0.6})
    assert low_hand["risk_score"] > high_hand["risk_score"]

    # 3. Higher imperviousness strictly increases riskScore
    green_zone = compute_segment_risk(**{**base_kwargs, "impervious_pct": 42.0})
    dense_urban = compute_segment_risk(**{**base_kwargs, "impervious_pct": 92.0})
    assert dense_urban["risk_score"] > green_zone["risk_score"]

    # 4. Elevated flyover sheds runoff and remains substantially lower risk than low-HAND ground basin
    ground_heavy = compute_segment_risk(**{**base_kwargs, "rainfall_1h_mm": 90.0, "hand_m": 1.0, "is_elevated": False})
    flyover_heavy = compute_segment_risk(**{**base_kwargs, "rainfall_1h_mm": 90.0, "hand_m": 1.0, "is_elevated": True})
    assert flyover_heavy["risk_score"] < ground_heavy["risk_score"]
    assert flyover_heavy["risk_category"] == "low"


def test_missing_drainage_uncertainty_penalty_and_fallback_confidence():
    common = dict(
        elevation_m=3.2,
        slope_pct=0.9,
        hand_m=2.0,
        impervious_pct=85.0,
        rainfall_1h_mm=50.0,
        rainfall_6h_mm=90.0,
        rainfall_24h_mm=140.0,
        forecast_next_6h_mm=60.0,
        tide_height_m=4.6,
        drainage_efficiency_pct=75.0,
    )

    known_drain = compute_segment_risk(**common, drainage_data_known=True, data_freshness="live", is_weather_fallback=False)
    unknown_drain = compute_segment_risk(**common, drainage_data_known=False, data_freshness="live", is_weather_fallback=False)

    # Missing drainage adds uncertainty penalty & lists missing input explicitly
    assert unknown_drain["risk_score"] > known_drain["risk_score"]
    assert "local_swd_drainage_capacity" in unknown_drain["missing_inputs"]
    assert "local_swd_drainage_capacity" not in known_drain["missing_inputs"]

    # Weather fallback lowers confidence to 'low' and flags live_weather_observation missing
    fallback_run = compute_segment_risk(**common, drainage_data_known=True, data_freshness="offline", is_weather_fallback=True)
    assert fallback_run["confidence"] == "low"
    assert "live_weather_observation" in fallback_run["missing_inputs"]


def test_risk_api_model_version_provenance_and_explainability(isolated_client):
    grid = isolated_client.get("/api/risk-grid?offline_mode=true")
    assert grid.status_code == 200
    gdata = grid.json()
    assert gdata["modelVersion"] == MODEL_VERSION
    assert gdata["summary"]["uncertainDrainageSegments"] > 0
    feat_props = gdata["features"][0]["properties"]
    for key in (
        "riskScore",
        "riskCategory",
        "confidence",
        "missingInputs",
        "modelVersion",
        "predictionTime",
        "forecastHorizon",
        "dataFreshness",
        "handM",
        "slopePct",
        "imperviousPct",
        "drainageDataKnown",
    ):
        assert key in feat_props

    hotspots = isolated_client.get("/api/hotspots?offline_mode=true")
    assert hotspots.status_code == 200
    top_spot = hotspots.json()["hotspots"][0]
    assert top_spot["modelVersion"] == MODEL_VERSION
    assert 0 <= top_spot["riskScore"] <= 100

    explain = isolated_client.get("/api/explain?lat=19.0076&lng=72.8424&offline_mode=true")
    assert explain.status_code == 200
    edata = explain.json()
    assert edata["modelVersion"] == MODEL_VERSION
    assert edata["dataFreshness"] == "offline"
    assert edata["confidence"] == "low"
    assert len(edata["factors"]) >= 4
    factor_labels = {f["label"] for f in edata["factors"]}
    assert "Rainfall & 6h Forecast" in factor_labels
    assert "DEM Terrain & HAND Proxy" in factor_labels
    assert "Coastal Tidal Context" in factor_labels

    manifest = isolated_client.get("/api/geospatial-manifest")
    assert manifest.status_code == 200
    assert len(manifest.json()["datasets"]) >= 4
