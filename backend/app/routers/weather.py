from __future__ import annotations

import asyncio
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from cachetools import TTLCache
from fastapi import APIRouter, Depends, HTTPException, Query

from app.config import settings
from app.services.memory import memory_store
from app.services.security import rate_limit_reports

IST = timezone(timedelta(hours=5, minutes=30))
GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
PROVIDER_LABEL = "Model conditions (Open-Meteo)"
ATTRIBUTION_TEXT = "Weather data by Open-Meteo.com (CC BY 4.0, non-commercial free tier)"

# 10-minute fresh TTL cache + 5-minute negative fallback cache + 6-hour stale-if-error fallback
_FRESH_TTL_S = 600
_NEGATIVE_TTL_S = 300
_STALE_MAX_S = 21600
_fresh_cache: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=256, ttl=_FRESH_TTL_S)
_negative_cache: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=256, ttl=_NEGATIVE_TTL_S)
_stale_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_inflight_locks: dict[str, asyncio.Lock] = {}
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
_history_cache: dict[int, dict[str, Any]] = {}


def _get_lock(key: str) -> asyncio.Lock:
    lock = _inflight_locks.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _inflight_locks[key] = lock
    return lock


router = APIRouter(prefix="/api/weather", tags=["weather"])


@router.get("/search", dependencies=[Depends(rate_limit_reports)])
async def search_india_locations(
    q: str = Query(..., min_length=2, max_length=80),
):
    """Search Indian cities/locations via Open-Meteo Geocoding (countryCode=IN)."""
    params = {
        "name": q.strip(),
        "count": 10,
        "language": "en",
        "format": "json",
        "countryCode": "IN",
    }
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(GEOCODING_URL, params=params)
            if resp.status_code == 429:
                raise HTTPException(status_code=503, detail="Geocoding provider rate-limited. Please retry shortly.")
            resp.raise_for_status()
            data = resp.json()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=503, detail="Geocoding provider unavailable.")

    results = data.get("results") if isinstance(data, dict) else None
    if not isinstance(results, list):
        return {"query": q.strip(), "results": []}

    out = []
    for item in results:
        if not isinstance(item, dict):
            continue
        lat = item.get("latitude")
        lon = item.get("longitude")
        name = item.get("name")
        if name is None or lat is None or lon is None:
            continue
        out.append(
            {
                "name": str(name),
                "state": str(item.get("admin1") or ""),
                "lat": float(lat),
                "lon": float(lon),
            }
        )
    return {"query": q.strip(), "results": out}


@router.get("/forecast")
async def get_india_forecast(
    lat: float = Query(..., ge=6.0, le=37.5, allow_inf_nan=False),
    lon: float = Query(..., ge=68.0, le=97.5, allow_inf_nan=False),
    name: str = Query(default="Selected Location", max_length=100),
):
    """Fetch 48h hourly and 7d daily Open-Meteo forecast for an Indian location."""
    key = f"{round(lat, 2):.2f},{round(lon, 2):.2f}"
    now_dt = datetime.now(IST)
    now_mono = time.monotonic()

    cached = _fresh_cache.get(key)
    if cached is not None:
        return {**cached, "name": name, "freshness": "cached", "ageMinutes": 0}

    neg_cached = _negative_cache.get(key)
    if neg_cached is not None:
        return {**neg_cached, "name": name}

    lock = _get_lock(key)
    async with lock:
        cached = _fresh_cache.get(key)
        if cached is not None:
            return {**cached, "name": name, "freshness": "cached", "ageMinutes": 0}
        neg_cached = _negative_cache.get(key)
        if neg_cached is not None:
            return {**neg_cached, "name": name}

        params = {
            "latitude": round(lat, 4),
            "longitude": round(lon, 4),
            "current": "temperature_2m,relative_humidity_2m,precipitation,weather_code,cloud_cover,wind_speed_10m",
            "hourly": "temperature_2m,precipitation,precipitation_probability,weather_code",
            "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max",
            "forecast_days": 7,
            "timezone": "Asia/Kolkata",
        }
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(FORECAST_URL, params=params)
                if resp.status_code == 429:
                    raise httpx.HTTPStatusError("Rate limited", request=resp.request, response=resp)
                resp.raise_for_status()
                raw = resp.json()

            if not isinstance(raw, dict) or not isinstance(raw.get("current"), dict):
                raise ValueError("Malformed forecast payload")

            curr = raw["current"]
            hourly = raw.get("hourly") if isinstance(raw.get("hourly"), dict) else {}
            daily = raw.get("daily") if isinstance(raw.get("daily"), dict) else {}

            precip = curr.get("precipitation")
            payload = {
                "name": name,
                "lat": round(lat, 4),
                "lon": round(lon, 4),
                "provider": PROVIDER_LABEL,
                "attribution": ATTRIBUTION_TEXT,
                "providerTime": curr.get("time"),
                "fetchedAt": now_dt.isoformat(),
                "freshness": "live",
                "ageMinutes": 0,
                "availability": {
                    "temperature2m": curr.get("temperature_2m") is not None,
                    "relativeHumidity2m": curr.get("relative_humidity_2m") is not None,
                    "precipitation": precip is not None,
                    "weatherCode": curr.get("weather_code") is not None,
                    "cloudCover": curr.get("cloud_cover") is not None,
                    "windSpeed10m": curr.get("wind_speed_10m") is not None,
                },
                "current": {
                    "temperature2m": curr.get("temperature_2m"),
                    "relativeHumidity2m": curr.get("relative_humidity_2m"),
                    "precipitation": precip,
                    "weatherCode": curr.get("weather_code"),
                    "cloudCover": curr.get("cloud_cover"),
                    "windSpeed10m": curr.get("wind_speed_10m"),
                },
                "hourly": {
                    "time": (hourly.get("time") or [])[:48],
                    "temperature2m": (hourly.get("temperature_2m") or [])[:48],
                    "precipitation": (hourly.get("precipitation") or [])[:48],
                    "precipitationProbability": (hourly.get("precipitation_probability") or [])[:48],
                    "weatherCode": (hourly.get("weather_code") or [])[:48],
                },
                "daily": {
                    "time": (daily.get("time") or [])[:7],
                    "weatherCode": (daily.get("weather_code") or [])[:7],
                    "temperature2mMax": (daily.get("temperature_2m_max") or [])[:7],
                    "temperature2mMin": (daily.get("temperature_2m_min") or [])[:7],
                    "precipitationSum": (daily.get("precipitation_sum") or [])[:7],
                    "precipitationProbabilityMax": (daily.get("precipitation_probability_max") or [])[:7],
                },
                "alerts": [],
                "alertsSource": "none",
            }
            _fresh_cache[key] = payload
            _stale_cache[key] = (now_mono, payload)
            return payload

        except Exception:
            stale_entry = _stale_cache.get(key)
            if stale_entry is not None:
                stored_at, stale_payload = stale_entry
                age_s = now_mono - stored_at
                if age_s <= _STALE_MAX_S:
                    stale_out = {
                        **stale_payload,
                        "name": name,
                        "freshness": "stale",
                        "ageMinutes": max(1, int(age_s // 60)),
                    }
                    _negative_cache[key] = stale_out
                    return stale_out
            fallback_out = {
                "name": name,
                "lat": round(lat, 4),
                "lon": round(lon, 4),
                "provider": PROVIDER_LABEL,
                "attribution": ATTRIBUTION_TEXT,
                "providerTime": None,
                "fetchedAt": now_dt.isoformat(),
                "freshness": "unavailable",
                "ageMinutes": None,
                "availability": {
                    "temperature2m": False,
                    "relativeHumidity2m": False,
                    "precipitation": False,
                    "weatherCode": False,
                    "cloudCover": False,
                    "windSpeed10m": False,
                },
                "current": None,
                "hourly": None,
                "daily": None,
                "alerts": [],
                "alertsSource": "none",
            }
            _negative_cache[key] = fallback_out
            return fallback_out


@router.get("/history/events")
async def get_mumbai_history_events(year: int | None = Query(default=None, ge=2019, le=2025)):
    """Expose unverified Flood Memory historical reference events for Mumbai."""
    all_events = memory_store.get_archive().get("events", [])
    years_with_events = sorted({int(str(e.get("eventDate", ""))[:4]) for e in all_events if str(e.get("eventDate", ""))[:4].isdigit()})
    filtered = (
        [e for e in all_events if str(e.get("eventDate", "")).startswith(str(year))]
        if year is not None
        else all_events
    )
    return {
        "year": year,
        "yearsWithEvents": years_with_events,
        "events": filtered,
        "attribution": "FloodGuard Mumbai Flood Memory (unverified historical reference archive, 2019-2024).",
        "limitations": "Historical reference entries are unverified contextual records, not confirmed flood footprints or calibrated sensor measurements.",
    }


@router.get("/history/rainfall")
async def get_mumbai_history_rainfall(year: int = Query(..., ge=2019, le=2025)):
    """Fetch Open-Meteo ERA5 reanalysis daily precipitation sums for Mumbai for a given year."""
    if year in _history_cache:
        return _history_cache[year]

    today_str = datetime.now(IST).strftime("%Y-%m-%d")
    start_date = f"{year}-01-01"
    end_date = min(f"{year}-12-31", today_str)
    params = {
        "latitude": settings.mumbai_lat,
        "longitude": settings.mumbai_lng,
        "start_date": start_date,
        "end_date": end_date,
        "daily": "precipitation_sum",
        "timezone": "Asia/Kolkata",
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(ARCHIVE_URL, params=params)
            resp.raise_for_status()
            raw = resp.json()
        daily = raw.get("daily") if isinstance(raw, dict) else None
        times = (daily or {}).get("time") or []
        sums = (daily or {}).get("precipitation_sum") or []
        if not isinstance(times, list) or not isinstance(sums, list):
            raise ValueError("Malformed archive payload")

        monthly = [0.0] * 12
        day_pairs: list[tuple[str, float]] = []
        for d_str, val in zip(times, sums):
            if val is None:
                continue
            v = round(max(0.0, float(val)), 1)
            day_pairs.append((str(d_str), v))
            try:
                m_idx = int(str(d_str)[5:7]) - 1
                if 0 <= m_idx < 12:
                    monthly[m_idx] = round(monthly[m_idx] + v, 1)
            except Exception:
                pass

        top5 = sorted(day_pairs, key=lambda x: x[1], reverse=True)[:5]
        result = {
            "year": year,
            "freshness": "historical",
            "label": "HISTORICAL, reanalysis model data. Coarse resolution; extreme local rainfall can be under-represented.",
            "attribution": "Historical reanalysis by Open-Meteo.com (ERA5, CC BY 4.0)",
            "daily": {"time": times, "precipitationSum": sums},
            "monthlyTotals": monthly,
            "top5Days": [{"date": d, "precipitationMm": v} for d, v in top5],
        }
        _history_cache[year] = result
        return result
    except Exception:
        return {
            "year": year,
            "freshness": "unavailable",
            "label": "HISTORICAL, reanalysis model data. Coarse resolution; extreme local rainfall can be under-represented.",
            "attribution": "Historical reanalysis by Open-Meteo.com (ERA5, CC BY 4.0)",
            "daily": None,
            "monthlyTotals": [],
            "top5Days": [],
        }
