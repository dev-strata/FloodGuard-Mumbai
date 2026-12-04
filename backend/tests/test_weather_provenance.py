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
        "current": {
            "time": now_ist.strftime("%Y-%m-%dT%H:00"),
            "sea_level_height_msl": 1.2,
            "wave_height": 1.4,
        },
        "hourly": {"time": times[:24], "sea_level_height_msl": sea_vals[:24]},
    }
    return weather_json, marine_json


def test_live_cache_stale_invalid_timestamp_and_unavailable_provenance(isolated_client):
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
    assert live["rainfallAvailable"] is True
    assert live["marineAvailable"] is True
    assert live["seaLevelMslM"] == 1.2
    assert live["marine"]["datumProvisional"] is True
    assert "not a calibrated" in live["provenance"]["tideContextNote"].lower()
    assert live["rainfall1hMm"] == 10.0
    assert live["rainfall6hMm"] == 20.0
    assert live["rainfall24hMm"] == 56.0
    assert live["forecastNext1hMm"] == 5.0
    assert live["forecastNext6hMm"] == 30.0

    # Cached TTL hit
    cached = isolated_client.get("/api/telemetry").json()
    assert cached["source"] == "open-meteo-cached"
    assert cached["provenance"]["status"] == "cached"

    # Simulated process restart clearing RAM caches & RAM LKG -> recovers persisted LKG snapshot!
    weather_tide._weather_cache.clear()
    weather_tide._marine_cache.clear()
    weather_tide._last_known_good_weather = None
    weather_tide._last_known_good_marine = None
    failing_get = AsyncMock(side_effect=httpx.ConnectError("API down"))
    with patch.object(httpx.AsyncClient, "get", new=failing_get):
        recovered = isolated_client.get("/api/telemetry").json()
    assert recovered["rainfallAvailable"] is True
    assert recovered["marineAvailable"] is True
    assert recovered["rainfall1hMm"] == 10.0
    assert recovered["provenance"]["status"] in ("cached", "stale")

    # Future timestamp -> explicitly flagged invalid_timestamp (never silently clamped as fresh)
    age_m, ts_valid, _ = weather_tide.validate_timestamp("2099-01-01T12:00")
    assert ts_valid is False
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

    # Cold-start outage with NO persisted LKG -> honest UNAVAILABLE (no fake 96.5 mm/hr substituted)
    weather_tide.reset_weather_cache()
    with patch.object(httpx.AsyncClient, "get", new=failing_get):
        unavail = isolated_client.get("/api/telemetry").json()
    assert unavail["source"] == "unavailable"
    assert unavail["provenance"]["status"] == "unavailable"
    assert unavail["rainfallAvailable"] is False
    assert unavail["marineAvailable"] is False
    assert unavail["rainfallMmHr"] is None
    assert unavail["tideHeightM"] is None

    # Explicit offline demo mode returns explicitly labelled SIMULATED demo snapshot
    demo = isolated_client.get("/api/telemetry?offline_mode=true").json()
    assert demo["source"] == "simulated-monsoon-demo"
    assert demo["provenance"]["status"] == "simulated"
    assert demo["provenance"]["isDemo"] is True
    assert demo["provenance"]["isSimulated"] is True

    # Scenario scaling changes rainfall6hMm consistently with rainfallDurationHours
    sim_short = isolated_client.get("/api/telemetry?rainfall_mm_hr=80&rainfall_duration_hours=1&offline_mode=true").json()
    sim_long = isolated_client.get("/api/telemetry?rainfall_mm_hr=80&rainfall_duration_hours=6&drain_intervention_boost_pct=20&offline_mode=true").json()
    assert sim_long["provenance"]["status"] == "simulated"
    assert sim_long["rainfall6hMm"] > sim_short["rainfall6hMm"]
    assert sim_long["drainageEfficiencyPct"] > sim_short["drainageEfficiencyPct"]


def test_independent_weather_and_marine_failure_isolation(isolated_client):
    w_json, m_json = _mock_open_meteo_payloads()

    # Case 1: Weather succeeds, Marine times out -> rainfall stays live, marine becomes unavailable
    weather_tide.reset_weather_cache()

    async def marine_timeout_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        if "marine-api" in url:
            raise httpx.ReadTimeout("Marine timed out", request=req)
        return httpx.Response(200, json=w_json, request=req)

    with patch.object(httpx.AsyncClient, "get", new=marine_timeout_get):
        res1 = isolated_client.get("/api/telemetry").json()
    assert res1["rainfallAvailable"] is True
    assert res1["marineAvailable"] is False
    assert res1["partialAvailability"] is True
    assert res1["weather"]["status"] == "live"
    assert res1["marine"]["status"] == "unavailable"
    assert res1["rainfall1hMm"] == 10.0
    assert res1["tideHeightM"] is None

    # Risk grid and hotspots also handle partial/unavailable telemetry cleanly without TypeError
    grid1 = isolated_client.get("/api/risk-grid")
    assert grid1.status_code == 200
    assert grid1.json()["telemetry"]["marineAvailable"] is False

    # Case 2: Marine succeeds, Weather returns HTTP 429 + malformed JSON -> marine stays live, weather unavailable
    weather_tide.reset_weather_cache()

    async def weather_429_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        if "marine-api" in url:
            return httpx.Response(200, json=m_json, request=req)
        return httpx.Response(429, json={"error": "rate limited"}, request=req)

    with patch.object(httpx.AsyncClient, "get", new=weather_429_get):
        res2 = isolated_client.get("/api/telemetry").json()
    assert res2["rainfallAvailable"] is False
    assert res2["marineAvailable"] is True
    assert res2["weather"]["status"] == "unavailable"
    assert res2["marine"]["status"] == "live"
    assert res2["rainfallMmHr"] is None
    assert res2["tideHeightM"] is not None

    # Case 3: Malformed weather payload -> weather unavailable while marine works
    weather_tide.reset_weather_cache()

    async def malformed_weather_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        if "marine-api" in url:
            return httpx.Response(200, json=m_json, request=req)
        return httpx.Response(200, json={"unexpected": "shape"}, request=req)

    with patch.object(httpx.AsyncClient, "get", new=malformed_weather_get):
        res3 = isolated_client.get("/api/telemetry").json()
    assert res3["rainfallAvailable"] is False
    assert res3["marineAvailable"] is True
    assert res3["weather"]["error"] is not None

    # Case 4: Stale expiration beyond weather_stale_max_minutes -> transitions from STALE to UNAVAILABLE
    weather_tide.reset_weather_cache()
    old_ts = (datetime.now(weather_tide.IST) - timedelta(minutes=weather_tide.settings.weather_stale_max_minutes + 30)).isoformat()
    old_weather_snap = {
        "status": "live",
        "source": "open-meteo-live",
        "currentPrecipitationMmHr": 15.0,
        "past1hMm": 15.0,
        "fetchedAt": old_ts,
        "dataTimestamp": old_ts,
    }
    weather_tide.weather_snapshot_store.save_snapshot(
        "open_meteo_weather",
        provider_name="Open-Meteo",
        status="live",
        data_timestamp=old_ts,
        fetched_at=old_ts,
        valid_until=old_ts,
        lat=19.076,
        lng=72.8777,
        payload=old_weather_snap,
        quality_metadata={},
    )
    failing_get = AsyncMock(side_effect=httpx.ConnectError("API down"))
    with patch.object(httpx.AsyncClient, "get", new=failing_get):
        expired = isolated_client.get("/api/telemetry").json()
    assert expired["rainfallAvailable"] is False
    assert expired["weather"]["status"] == "unavailable"


def test_weather_supabase_persistence_and_5xx_timeout_handling(isolated_client):
    w_json, m_json = _mock_open_meteo_payloads()
    stored_rows: dict[str, dict] = {}

    class _Table:
        def __init__(self):
            self._key = None
            self._row = None

        def select(self, *_args):
            return self

        def eq(self, _col, val):
            self._key = val
            return self

        def limit(self, _n):
            return self

        def upsert(self, row, **_kwargs):
            self._row = row
            return self

        def execute(self):
            if self._row is not None:
                stored_rows[self._row["provider_key"]] = dict(self._row)
                return type("Res", (), {"data": [self._row]})()
            if self._key and self._key in stored_rows:
                return type("Res", (), {"data": [stored_rows[self._key]]})()
            return type("Res", (), {"data": []})()

    class _MockSupa:
        def table(self, name: str):
            assert name == "weather_snapshots"
            return _Table()

    weather_tide.weather_snapshot_store._client = _MockSupa()

    async def ok_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        return httpx.Response(200, json=m_json if "marine-api" in url else w_json, request=req)

    with patch.object(httpx.AsyncClient, "get", new=ok_get):
        live = isolated_client.get("/api/telemetry").json()
    assert live["provenance"]["status"] == "live"
    assert "open_meteo_weather" in stored_rows
    assert "open_meteo_marine" in stored_rows

    # Simulate fresh process restart + Open-Meteo 503 outage -> recovers from Supabase weather_snapshots
    weather_tide._weather_cache.clear()
    weather_tide._marine_cache.clear()
    weather_tide._last_known_good_weather = None
    weather_tide._last_known_good_marine = None

    async def err_503_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        return httpx.Response(503, json={"error": "upstream unavailable"}, request=req)

    with patch.object(httpx.AsyncClient, "get", new=err_503_get):
        recovered = isolated_client.get("/api/telemetry").json()
    assert recovered["rainfallAvailable"] is True
    assert recovered["marineAvailable"] is True
    assert recovered["rainfall1hMm"] == 10.0


def test_invalid_timestamp_never_poison_ram_or_db_cache(isolated_client):
    bad_w_json, bad_m_json = _mock_open_meteo_payloads(hour_offset=72)
    weather_tide.reset_weather_cache()

    async def future_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        return httpx.Response(200, json=bad_m_json if "marine-api" in url else bad_w_json, request=req)

    with patch.object(httpx.AsyncClient, "get", new=future_get):
        r1 = isolated_client.get("/api/telemetry").json()
    assert r1["provenance"]["status"] == "invalid_timestamp"
    assert r1["rainfallAvailable"] is False
    assert r1["rainfallMmHr"] is None
    assert "weather" not in weather_tide._weather_cache
    assert "marine" not in weather_tide._marine_cache

    # Even if an invalid-timestamp object were injected into RAM TTL cache, next read rejects it and never returns 'cached'
    weather_tide._weather_cache["weather"] = {
        "status": "live",
        "currentPrecipitationMmHr": 99.0,
        "past1hMm": 99.0,
        "fetchedAt": datetime.now(weather_tide.IST).isoformat(),
        "dataTimestamp": (datetime.now(weather_tide.IST) + timedelta(hours=72)).isoformat(),
        "timestampValid": True,
    }
    with patch.object(httpx.AsyncClient, "get", new=future_get):
        r2 = isolated_client.get("/api/telemetry").json()
    assert r2["provenance"]["status"] == "invalid_timestamp"
    assert r2["provenance"]["status"] != "cached"
    assert r2["rainfallAvailable"] is False
    assert r2["rainfallMmHr"] is None

    # Risk engine / risk-grid must NOT treat future rainfall as live dry/rain measurement
    with patch.object(httpx.AsyncClient, "get", new=future_get):
        grid = isolated_client.get("/api/risk-grid").json()
    assert grid["telemetry"]["rainfallAvailable"] is False
    assert grid["telemetry"]["provenance"]["status"] == "invalid_timestamp"
    assert any("live_weather_precipitation_unavailable" in f["properties"]["missingInputs"] for f in grid["features"][:5])

    # Persisted Postgres row with future dataTimestamp must also be rejected (never cached/stale)
    weather_tide.reset_weather_cache()
    future_ts = (datetime.now(weather_tide.IST) + timedelta(hours=48)).isoformat()
    bad_db_row = {
        "status": "live",
        "currentPrecipitationMmHr": 77.0,
        "past1hMm": 77.0,
        "fetchedAt": datetime.now(weather_tide.IST).isoformat(),
        "dataTimestamp": future_ts,
        "timestampValid": True,
    }

    class _BadDbTable:
        def select(self, *_a):
            return self

        def eq(self, *_a):
            return self

        def limit(self, *_a):
            return self

        def execute(self):
            return type("Res", (), {"data": [{"payload": bad_db_row}]})()

    class _BadDbClient:
        def table(self, _name):
            return _BadDbTable()

    weather_tide.weather_snapshot_store._client = _BadDbClient()
    down_get = AsyncMock(side_effect=httpx.ConnectError("API down"))
    with patch.object(httpx.AsyncClient, "get", new=down_get):
        r3 = isolated_client.get("/api/telemetry").json()
    assert r3["rainfallAvailable"] is False
    assert r3["provenance"]["status"] != "cached"
    assert r3["provenance"]["status"] != "stale"


def test_persistence_retry_on_failure_and_concurrency_coalescing(isolated_client):
    import asyncio

    w_json, m_json = _mock_open_meteo_payloads()
    weather_tide.reset_weather_cache()
    db_calls = {"fail": True, "writes": 0, "stored": {}}

    class _FlakySupaTable:
        def __init__(self):
            self._row = None
            self._key = None

        def select(self, *_a):
            return self

        def eq(self, _c, k):
            self._key = k
            return self

        def limit(self, _n):
            return self

        def upsert(self, row, **_kw):
            self._row = row
            return self

        def execute(self):
            if self._row is not None:
                if db_calls["fail"]:
                    raise RuntimeError("Transient Supabase 503")
                db_calls["writes"] += 1
                db_calls["stored"][self._row["provider_key"]] = dict(self._row)
                return type("Res", (), {"data": [self._row]})()
            if self._key in db_calls["stored"]:
                return type("Res", (), {"data": [db_calls["stored"][self._key]]})()
            return type("Res", (), {"data": []})()

    class _FlakySupa:
        def table(self, _n):
            return _FlakySupaTable()

    weather_tide.weather_snapshot_store._client = _FlakySupa()
    http_counts = {"weather": 0, "marine": 0}

    async def slow_ok_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        await asyncio.sleep(0.03)
        if "marine-api" in url:
            http_counts["marine"] += 1
            return httpx.Response(200, json=m_json, request=req)
        http_counts["weather"] += 1
        return httpx.Response(200, json=w_json, request=req)

    # 1. Failed DB persistence still serves live data AND does NOT lock out _last_persisted_at throttle
    async def run_concurrent():
        with patch.object(httpx.AsyncClient, "get", new=slow_ok_get):
            results = await asyncio.gather(*[weather_tide.fetch_live_mumbai_telemetry() for _ in range(5)])
        return results

    res_batch = asyncio.run(run_concurrent())
    assert all(r["provenance"]["status"] == "live" or r["provenance"]["status"] == "cached" for r in res_batch)
    assert http_counts["weather"] == 1
    assert http_counts["marine"] == 1
    assert "open_meteo_weather" not in weather_tide._last_persisted_at

    # 2. Next fetch after DB recovers retries persistence cleanly (no 300s lockout)
    db_calls["fail"] = False
    weather_tide._weather_cache.clear()
    weather_tide._marine_cache.clear()
    with patch.object(httpx.AsyncClient, "get", new=slow_ok_get):
        asyncio.run(weather_tide.fetch_live_mumbai_telemetry())
    assert db_calls["writes"] >= 2
    assert "open_meteo_weather" in weather_tide._last_persisted_at

    # 3. Older concurrent/late response never overwrites newer snapshot already in RAM
    older_w, _ = _mock_open_meteo_payloads(hour_offset=-3)
    older_w["current"]["rain"] = 1.0
    weather_tide._weather_cache.clear()

    async def older_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        return httpx.Response(200, json=m_json if "marine-api" in url else older_w, request=req)

    with patch.object(httpx.AsyncClient, "get", new=older_get):
        guarded = asyncio.run(weather_tide.fetch_live_mumbai_telemetry())
    assert guarded["rainfall1hMm"] == 10.0  # retained newer 10.0mm over older 1.0mm


def test_mixed_partial_provenance_and_missing_weather_hydrology(isolated_client):
    from app.services.hydrology import compute_segment_risk

    w_json, m_json = _mock_open_meteo_payloads()

    # Weather LIVE + Marine UNAVAILABLE -> overall status 'partial' (NOT 'live')
    weather_tide.reset_weather_cache()

    async def marine_down(self, url, **kwargs):
        req = httpx.Request("GET", url)
        if "marine-api" in url:
            raise httpx.ConnectError("marine down")
        return httpx.Response(200, json=w_json, request=req)

    with patch.object(httpx.AsyncClient, "get", new=marine_down):
        partial = isolated_client.get("/api/telemetry").json()
    assert partial["provenance"]["status"] == "partial"
    assert partial["provenance"]["weatherStatus"] == "live"
    assert partial["provenance"]["marineStatus"] == "unavailable"
    assert partial["provenance"]["weatherFetchedAt"] is not None
    assert partial["provenance"]["marineFetchedAt"] is None
    assert partial["provenance"]["weatherDataTimestamp"] is not None

    # Weather CACHED + Marine LIVE -> overall status 'cached' (never falsely promoted to 'live')
    async def marine_ok(self, url, **kwargs):
        return httpx.Response(200, json=m_json, request=httpx.Request("GET", url))

    with patch.object(httpx.AsyncClient, "get", new=marine_ok):
        mixed_cached = isolated_client.get("/api/telemetry").json()
    assert mixed_cached["provenance"]["weatherStatus"] == "cached"
    assert mixed_cached["provenance"]["marineStatus"] == "live"
    assert mixed_cached["provenance"]["status"] == "cached"

    # Unknown rainfall in hydrology must NOT masquerade as measured 0mm dry weather
    dry_measured = compute_segment_risk(
        elevation_m=1.5,
        slope_pct=0.4,
        hand_proxy_m=1.0,
        imperviousness_proxy_pct=88.0,
        structure_class="underpass",
        rainfall_1h_mm=0.0,
        rainfall_available=True,
        data_freshness="live",
    )
    missing_rain = compute_segment_risk(
        elevation_m=1.5,
        slope_pct=0.4,
        hand_proxy_m=1.0,
        imperviousness_proxy_pct=88.0,
        structure_class="underpass",
        rainfall_1h_mm=None,
        rainfall_available=False,
        data_freshness="unavailable",
    )
    assert missing_rain["risk_score"] > dry_measured["risk_score"] + 15.0
    assert missing_rain["data_quality_level"] == "low"
    assert "live_weather_precipitation_unavailable" in missing_rain["missing_inputs"]
    assert "not assumed zero" in missing_rain["factors"][0]["value"].lower()

    # Stale telemetry in routing appends explicit weather-uncertainty limitation
    weather_tide.reset_weather_cache()
    with patch.object(httpx.AsyncClient, "get", new=AsyncMock(side_effect=httpx.ConnectError("all down"))):
        route_unavail = isolated_client.post(
            "/api/route",
            json={
                "originLat": 19.0076,
                "originLng": 72.8424,
                "destLat": 19.0837,
                "destLng": 72.8407,
                "vehicleType": "sedan",
            },
        ).json()
    assert route_unavail["telemetry"]["provenance"]["status"] == "unavailable"
    assert any("weather forcing unavailable or stale" in lim.lower() for lim in route_unavail["routeLimitations"])




def test_weather_429_fallback_and_sanitized_provider_errors(isolated_client):
    w_json, m_json = _mock_open_meteo_payloads()

    async def ok_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        return httpx.Response(200, json=m_json if "marine-api" in url else w_json, request=req)

    with patch.object(httpx.AsyncClient, "get", new=ok_get):
        live = isolated_client.get("/api/telemetry").json()
    assert live["provenance"]["status"] == "live"

    # Clear RAM cache and simulate HTTP 429 with Retry-After -> falls back to persisted snapshot
    weather_tide._weather_cache.clear()
    weather_tide._marine_cache.clear()
    weather_tide._last_known_good_weather = None
    weather_tide._last_known_good_marine = None

    async def rate_limited_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        return httpx.Response(429, headers={"Retry-After": "12"}, json={"error": "rate limit"}, request=req)

    with patch.object(httpx.AsyncClient, "get", new=rate_limited_get):
        fallback = isolated_client.get("/api/telemetry").json()
    assert fallback["rainfallAvailable"] is True
    assert fallback["provenance"]["status"] in ("cached", "stale")

    # When NO cached weather exists, return unavailable with sanitized error (no raw URL)
    weather_tide.reset_weather_cache()
    with patch.object(httpx.AsyncClient, "get", new=rate_limited_get):
        unavail = isolated_client.get("/api/telemetry").json()
    assert unavail["rainfallAvailable"] is False
    assert unavail["provenance"]["status"] == "unavailable"
    note_txt = str(unavail["provenance"].get("note") or "")
    assert "https://api.open-meteo.com" not in note_txt
