from __future__ import annotations

from datetime import datetime
from unittest.mock import AsyncMock, patch

import httpx

from app.services import weather_tide


def _mock_open_meteo_payloads():
    now_ist = datetime.now(weather_tide.IST)
    # Build 36 hourly timestamps spanning past 24h through next 12h
    times = []
    rain_vals = []
    sea_vals = []
    for offset_h in range(-23, 13):
        from datetime import timedelta

        dt = (now_ist + timedelta(hours=offset_h)).replace(minute=0, second=0, microsecond=0)
        times.append(dt.strftime("%Y-%m-%dT%H:00"))
        # 2.0 mm/hr historical, 10.0 mm/hr current, 5.0 mm/hr forecast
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


def test_live_cache_stale_and_offline_provenance(isolated_client):
    w_json, m_json = _mock_open_meteo_payloads()

    def make_response(url: str) -> httpx.Response:
        req = httpx.Request("GET", url)
        data = m_json if "marine-api" in url else w_json
        return httpx.Response(200, json=data, request=req)

    # 1. Transient failure once, then succeeds on retry -> LIVE status + 1h/6h/24h/+6h forecast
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
    assert live["provenance"]["isFallback"] is False
    assert live["provenance"]["isSimulated"] is False
    assert live["rainfall1hMm"] == 10.0
    assert live["rainfall6hMm"] == 20.0  # 5 * 2.0 + 10.0
    assert live["rainfall24hMm"] == 56.0  # 23 * 2.0 + 10.0
    assert live["forecastNext1hMm"] == 5.0
    assert live["forecastNext6hMm"] == 30.0  # 6 * 5.0

    # 2. Second immediate call hits 15-min TTL cache -> CACHED status
    cached = isolated_client.get("/api/telemetry").json()
    assert cached["source"] == "open-meteo-cached"
    assert cached["provenance"]["status"] == "cached"
    assert cached["provenance"]["isFallback"] is False

    # 3. Expire TTL cache while _last_known_good stays; simulate Open-Meteo outage -> STALE status
    weather_tide._telemetry_cache.clear()
    failing_get = AsyncMock(side_effect=httpx.ConnectError("API down"))
    with patch.object(httpx.AsyncClient, "get", new=failing_get):
        stale = isolated_client.get("/api/telemetry").json()

    assert stale["source"] == "open-meteo-stale"
    assert stale["provenance"]["status"] == "stale"
    assert stale["provenance"]["isFallback"] is True
    assert stale["rainfall1hMm"] == 10.0

    # 4. Cold-start outage (no _last_known_good) -> honest OFFLINE fallback
    weather_tide.reset_weather_cache()
    with patch.object(httpx.AsyncClient, "get", new=failing_get):
        offline = isolated_client.get("/api/telemetry").json()

    assert offline["source"] == "cached-monsoon-fallback"
    assert offline["provenance"]["status"] == "offline"
    assert offline["provenance"]["isFallback"] is True
    assert offline["provenance"]["isSimulated"] is False

    # 5. Simulator override marks SIMULATED without corrupting live baseline
    sim = isolated_client.get("/api/telemetry?rainfall_mm_hr=135&offline_mode=true").json()
    assert sim["source"] == "simulated"
    assert sim["provenance"]["status"] == "simulated"
    assert sim["provenance"]["isSimulated"] is True
    assert sim["rainfallMmHr"] == 135.0
