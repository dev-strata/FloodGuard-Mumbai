from __future__ import annotations

import time
from fastapi.testclient import TestClient

from app.main import app
from app.routers import weather as weather_router


def test_weather_search_validation_and_india_filter(monkeypatch):
    client = TestClient(app)
    assert client.get("/api/weather/search?q=a").status_code == 422
    assert client.get("/api/weather/search?q=" + ("x" * 81)).status_code == 422

    class FakeResp:
        status_code = 200

        def raise_for_status(self):
            return None

        def json(self):
            return {
                "results": [
                    {"name": "Pune", "admin1": "Maharashtra", "latitude": 18.52, "longitude": 73.85}
                ]
            }

    async def fake_get(self, url, params=None):
        assert params["countryCode"] == "IN"
        return FakeResp()

    monkeypatch.setattr("httpx.AsyncClient.get", fake_get)
    resp = client.get("/api/weather/search?q=Pune")
    assert resp.status_code == 200
    body = resp.json()
    assert body["results"] == [{"name": "Pune", "state": "Maharashtra", "lat": 18.52, "lon": 73.85}]


def test_weather_forecast_out_of_bounds_rejected():
    client = TestClient(app)
    assert client.get("/api/weather/forecast?lat=51.5&lon=-0.12").status_code == 422
    assert client.get("/api/weather/forecast?lat=19.07&lon=120.0").status_code == 422


def test_weather_forecast_missing_rainfall_429_and_stale_cache(monkeypatch):
    weather_router._fresh_cache.clear()
    weather_router._stale_cache.clear()
    client = TestClient(app)

    class LiveMissingRainResp:
        status_code = 200

        def raise_for_status(self):
            return None

        def json(self):
            return {
                "current": {
                    "time": "2026-12-05T04:00",
                    "temperature_2m": 27.4,
                    "relative_humidity_2m": 82,
                    "precipitation": None,
                    "weather_code": 3,
                    "cloud_cover": 60,
                    "wind_speed_10m": 12.0,
                },
                "hourly": {"time": ["2026-12-05T04:00"], "temperature_2m": [27.4], "precipitation": [None], "precipitation_probability": [20], "weather_code": [3]},
                "daily": {"time": ["2026-12-05"], "weather_code": [3], "temperature_2m_max": [31.0], "temperature_2m_min": [24.0], "precipitation_sum": [0.0], "precipitation_probability_max": [20]},
            }

    async def fake_live(self, url, params=None):
        return LiveMissingRainResp()

    monkeypatch.setattr("httpx.AsyncClient.get", fake_live)
    r1 = client.get("/api/weather/forecast?lat=18.52&lon=73.85&name=Pune")
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["freshness"] == "live"
    assert d1["current"]["precipitation"] is None
    assert d1["availability"]["precipitation"] is False
    assert d1["alerts"] == []
    assert d1["alertsSource"] == "none"

    # Expire fresh cache, keep stale cache, and simulate HTTP 429
    weather_router._fresh_cache.clear()
    key = "18.52,73.85"
    stored_at, payload = weather_router._stale_cache[key]
    weather_router._stale_cache[key] = (time.monotonic() - 180, payload)

    class RateLimitedResp:
        status_code = 429
        request = None

    async def fake_429(self, url, params=None):
        return RateLimitedResp()

    monkeypatch.setattr("httpx.AsyncClient.get", fake_429)
    r2 = client.get("/api/weather/forecast?lat=18.52&lon=73.85&name=Pune")
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["freshness"] == "stale"
    assert d2["ageMinutes"] >= 3


def test_history_events_and_rainfall_endpoints(monkeypatch):
    weather_router._history_cache.clear()
    client = TestClient(app)

    r_ev = client.get("/api/weather/history/events?year=2022")
    assert r_ev.status_code == 200
    assert r_ev.json()["events"] == []
    assert 2019 in r_ev.json()["yearsWithEvents"]

    class FakeArchiveResp:
        status_code = 200

        def raise_for_status(self):
            return None

        def json(self):
            return {
                "daily": {
                    "time": ["2020-08-05", "2020-08-06"],
                    "precipitation_sum": [124.5, 42.0],
                }
            }

    async def fake_archive(self, url, params=None):
        return FakeArchiveResp()

    monkeypatch.setattr("httpx.AsyncClient.get", fake_archive)
    r_rain = client.get("/api/weather/history/rainfall?year=2020")
    assert r_rain.status_code == 200
    body = r_rain.json()
    assert body["freshness"] == "historical"
    assert body["top5Days"][0]["date"] == "2020-08-05"

    weather_router._history_cache.clear()

    async def fake_fail(self, url, params=None):
        raise RuntimeError("upstream down")

    monkeypatch.setattr("httpx.AsyncClient.get", fake_fail)
    r_fail = client.get("/api/weather/history/rainfall?year=2021")
    assert r_fail.status_code == 200
    assert r_fail.json()["freshness"] == "unavailable"
