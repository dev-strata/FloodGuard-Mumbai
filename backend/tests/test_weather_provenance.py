from __future__ import annotations

from datetime import datetime, timedelta
from unittest.mock import AsyncMock, patch

import httpx

from app.services import weather_tide


def _mock_open_meteo_payloads(hour_offset: int = 0):
    now_ist = datetime.now(weather_tide.IST) + timedelta(hours=hour_offset)
    times = []
    rain_vals = []
    sea_vals = []
    for offset_h in range(-23, 13):
        dt = (now_ist + timedelta(hours=offset_h)).replace(minute=0, second=0, microsecond=0)
        times.append(dt.strftime("%Y-%m-%dT%H:00"))
        if offset_h < 0:
            rain_vals.append(2.0)
        elif offset_h == 0:
            rain_vals.append(10.0)
        else:
            rain_vals.append(5.0)
        sea_vals.append(1.2)

    weather_json = {
        "current": {
            "time": now_ist.strftime("%Y-%m-%dT%H:00"),
            "rain": 10.0,
            "precipitation": 10.0,
            "relative_humidity_2m": 88,
            "wind_speed_10m": 22.5,
        },
        "hourly": {"time": times, "rain": rain_vals, "precipitation": rain_vals},
    }
    marine_json = {
        "current": {"sea_level_height_msl": 1.2, "wave_height": 1.4},
        "hourly": {"time": times[:24], "sea_level_height_msl": sea_vals[:24]},
    }
    return weather_json, marine_json


def test_live_cache_stale_invalid_timestamp_and_offline_provenance(isolated_client):
    w_json, m_json = _mock_open_meteo_payloads()

    def make_response(url: str) -> httpx.Response:
        req = httpx.Request("GET", url)
        data = m_json if "marine-api" in url else w_json
        return httpx.Response(200, json=data, request=req)

    call_count = {"n": 0}

    async def flaky_get(self, url, **kwargs):
        call_count["n"] += 1
        if call_count["n"] == 1:
            raise httpx.ConnectError("transient network hiccup")
        return make_response(url)

    with patch.object(httpx.AsyncClient, "get", new=flaky_get):
        live = isolated_client.get("/api/telemetry").json()

    assert live["source"] == "open-meteo-live"
    assert live["provenance"]["status"] == "live"
    assert live["provenance"]["timestampValid"] is True
    assert live["provenance"]["sourceType"] == "numerical_weather_and_marine_model"
    assert "not an official colaba tide gauge" in live["provenance"]["tideContextNote"].lower()
    assert live["rainfall1hMm"] == 10.0
    assert live["rainfall6hMm"] == 20.0
    assert live["rainfall24hMm"] == 56.0
    assert live["forecastNext1hMm"] == 5.0
    assert live["forecastNext6hMm"] == 30.0

    # Cached TTL hit
    cached = isolated_client.get("/api/telemetry").json()
    assert cached["source"] == "open-meteo-cached"
    assert cached["provenance"]["status"] == "cached"

    # Stale recovery on outage
    weather_tide._telemetry_cache.clear()
    failing_get = AsyncMock(side_effect=httpx.ConnectError("API down"))
    with patch.object(httpx.AsyncClient, "get", new=failing_get):
        stale = isolated_client.get("/api/telemetry").json()
    assert stale["source"] == "open-meteo-stale"
    assert stale["provenance"]["status"] == "stale"

    # Future timestamp -> explicitly flagged invalid_timestamp (never silently clamped as fresh)
    age_m, ts_valid, _ = weather_tide.validate_timestamp("2099-01-01T12:00")
    assert ts_valid is False
    assert age_m is None
    assert age_m is None

    bad_w_json, bad_m_json = _mock_open_meteo_payloads(hour_offset=72)
    weather_tide.reset_weather_cache()

    async def future_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        return httpx.Response(200, json=bad_m_json if "marine-api" in url else bad_w_json, request=req)

    with patch.object(httpx.AsyncClient, "get", new=future_get):
        inv = isolated_client.get("/api/telemetry").json()
    assert inv["provenance"]["status"] == "invalid_timestamp"
    assert inv["provenance"]["timestampValid"] is False

    # Cold-start outage -> honest synthetic fallback with dataTimestamp=None
    weather_tide.reset_weather_cache()
    with patch.object(httpx.AsyncClient, "get", new=failing_get):
        offline = isolated_client.get("/api/telemetry").json()
    assert offline["source"] == "cached-monsoon-fallback"
    assert offline["provenance"]["status"] == "offline"
    assert offline["provenance"]["dataTimestamp"] is None
    assert offline["provenance"]["snapshotCreatedAt"] is not None

    # Scenario scaling changes rainfall6hMm consistently with rainfallDurationHours
    sim_short = isolated_client.get("/api/telemetry?rainfall_mm_hr=80&rainfall_duration_hours=1&offline_mode=true").json()
    sim_long = isolated_client.get("/api/telemetry?rainfall_mm_hr=80&rainfall_duration_hours=6&drain_intervention_boost_pct=20&offline_mode=true").json()
    assert sim_long["provenance"]["status"] == "simulated"
    assert sim_long["rainfall6hMm"] > sim_short["rainfall6hMm"]
    assert sim_long["drainageEfficiencyPct"] > sim_short["drainageEfficiencyPct"]
