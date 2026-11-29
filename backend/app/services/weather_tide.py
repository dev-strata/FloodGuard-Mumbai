from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
from cachetools import TTLCache

from app.config import settings

IST = timezone(timedelta(hours=5, minutes=30))

OPEN_METEO_LICENCE = "CC BY 4.0 (Open-Meteo Weather & Marine)"
FALLBACK_LICENCE = "Deterministic Synthetic Monsoon Snapshot (Offline Demo Only)"

# 15-minute fresh TTL cache + persistent last-known-good snapshot for honest stale fallback
_telemetry_cache: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=8, ttl=settings.cache_ttl_seconds)
_last_known_good: dict[str, Any] | None = None


def reset_weather_cache() -> None:
    """Clear TTL and last-known-good caches (used in automated tests)."""
    global _last_known_good
    _telemetry_cache.clear()
    _last_known_good = None


def _compute_age_minutes(iso_ts: str, now: datetime | None = None) -> int:
    try:
        ref_now = now or datetime.now(IST)
        dt = datetime.fromisoformat(iso_ts)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=IST)
        return max(0, int(round((ref_now - dt).total_seconds() / 60.0)))
    except Exception:
        return 0


def load_monsoon_fallback() -> dict[str, Any]:
    path = Path(settings.data_dir) / "monsoon_fallback_snapshot.json"
    now = datetime.now(IST)
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
    else:
        data = {
            "rainfallMmHr": 96.5,
            "rainfall24hMm": 248.0,
            "tideHeightM": 4.68,
            "tideTrend": "peak",
            "nextHighTideTime": "14:25 IST",
            "nextHighTideHeightM": 4.74,
            "tidalLockActive": True,
            "drainageEfficiencyPct": 62,
            "updatedAt": "2026-07-26T14:15:00+05:30",
            "windSpeedKmh": 44.0,
            "humidityPct": 96,
        }

    data_ts = str(data.get("updatedAt") or "2026-07-26T14:15:00+05:30")
    rain_1h = round(float(data.get("rainfallMmHr", 96.5)), 1)
    rain_24h = round(float(data.get("rainfall24hMm", 248.0)), 1)
    return {
        "rainfallMmHr": rain_1h,
        "rainfall1hMm": rain_1h,
        "rainfall6hMm": round(float(data.get("rainfall6hMm", min(rain_24h, rain_1h * 2.1))), 1),
        "rainfall24hMm": rain_24h,
        "forecastNext1hMm": round(float(data.get("forecastNext1hMm", rain_1h * 0.85)), 1),
        "forecastNext6hMm": round(float(data.get("forecastNext6hMm", rain_1h * 2.8)), 1),
        "tideHeightM": round(float(data.get("tideHeightM", 4.68)), 2),
        "tideTrend": data.get("tideTrend", "peak"),
        "nextHighTideTime": data.get("nextHighTideTime", "14:25 IST"),
        "nextHighTideHeightM": round(float(data.get("nextHighTideHeightM", 4.74)), 2),
        "tidalLockActive": bool(data.get("tidalLockActive", True)),
        "drainageEfficiencyPct": int(data.get("drainageEfficiencyPct", 62)),
        "source": "cached-monsoon-fallback",
        "provenance": {
            "status": "offline",
            "source": "cached-monsoon-fallback",
            "licence": FALLBACK_LICENCE,
            "fetchedAt": now.isoformat(),
            "dataTimestamp": data_ts,
            "ageMinutes": _compute_age_minutes(data_ts, now),
            "isFallback": True,
            "isSimulated": False,
            "note": "Offline heavy-monsoon snapshot active — NOT live weather.",
        },
        "updatedAt": data_ts,
        "windSpeedKmh": round(float(data.get("windSpeedKmh", 44.0)), 1),
        "humidityPct": int(data.get("humidityPct", 96)),
    }


def _convert_sea_level_to_mumbai_chart_datum(sea_level_m: float | None) -> float:
    """
    Open-Meteo Marine returns sea_level_height_msl relative to Mean Sea Level (~0m).
    Mumbai Apollo Bunder Chart Datum adds ~2.55m MSL offset (coastal context only).
    """
    if sea_level_m is None:
        return 3.45
    return round(max(0.8, min(5.3, sea_level_m + 2.55)), 2)


def _extract_rain_windows(
    hourly_times: list[str],
    hourly_rain: list[float | None],
    now: datetime,
    current_rain: float,
) -> tuple[float, float, float, float, float]:
    """Compute recent 1h/6h/24h accumulations and next 1h/6h forecast rainfall."""
    if not hourly_times or not hourly_rain:
        return (
            round(current_rain, 1),
            round(current_rain * 3.0, 1),
            round(current_rain * 6.0, 1),
            round(current_rain, 1),
            round(current_rain * 2.5, 1),
        )

    now_hour_str = now.strftime("%Y-%m-%dT%H:00")
    cur_idx = len(hourly_times) - 1
    for i, ts in enumerate(hourly_times):
        if ts >= now_hour_str:
            cur_idx = i
            break

    vals = [float(v or 0.0) for v in hourly_rain]
    past_1h = vals[cur_idx] if 0 <= cur_idx < len(vals) else current_rain
    past_6h = sum(vals[max(0, cur_idx - 5) : cur_idx + 1])
    past_24h = sum(vals[max(0, cur_idx - 23) : cur_idx + 1])
    next_1h = vals[cur_idx + 1] if cur_idx + 1 < len(vals) else past_1h
    next_6h = sum(vals[cur_idx + 1 : min(len(vals), cur_idx + 7)])
    return (
        round(max(current_rain, past_1h), 1),
        round(past_6h, 1),
        round(past_24h, 1),
        round(next_1h, 1),
        round(next_6h, 1),
    )


async def _get_with_retry(
    client: httpx.AsyncClient,
    url: str,
    retries: int = 2,
    base_delay_s: float = 0.35,
) -> httpx.Response:
    last_exc: Exception | None = None
    for attempt in range(retries + 1):
        try:
            resp = await client.get(url)
            resp.raise_for_status()
            return resp
        except Exception as exc:
            last_exc = exc
            if attempt < retries:
                await asyncio.sleep(base_delay_s * (2**attempt))
    assert last_exc is not None
    raise last_exc


async def fetch_live_mumbai_telemetry() -> dict[str, Any]:
    """
    Fetch Open-Meteo Weather & Marine data with retry/backoff, 15-min TTL cache,
    last-known-good STALE retention, and honest OFFLINE fallback.
    """
    global _last_known_good
    now = datetime.now(IST)
    cache_key = "mumbai_live_telemetry"

    if cache_key in _telemetry_cache:
        cached = dict(_telemetry_cache[cache_key])
        prov = dict(cached["provenance"])
        prov["status"] = "cached"
        prov["ageMinutes"] = _compute_age_minutes(prov["fetchedAt"], now)
        prov["note"] = f"Served from 15-min cache ({prov['ageMinutes']}m old)."
        cached["source"] = "open-meteo-cached"
        cached["provenance"] = prov
        return cached

    weather_url = (
        f"https://api.open-meteo.com/v1/forecast"
        f"?latitude={settings.mumbai_lat}&longitude={settings.mumbai_lng}"
        f"&current=rain,precipitation,relative_humidity_2m,wind_speed_10m"
        f"&hourly=rain,precipitation&past_days=1&forecast_days=1&timezone=Asia%2FKolkata"
    )
    marine_url = (
        f"https://marine-api.open-meteo.com/v1/marine"
        f"?latitude={settings.mumbai_coast_lat}&longitude={settings.mumbai_coast_lng}"
        f"&current=sea_level_height_msl,wave_height"
        f"&hourly=sea_level_height_msl&forecast_days=1&timezone=Asia%2FKolkata"
    )

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            w_resp, m_resp = await asyncio.gather(
                _get_with_retry(client, weather_url),
                _get_with_retry(client, marine_url),
            )
            w_data = w_resp.json()
            m_data = m_resp.json()

        w_curr = w_data.get("current", {})
        rain_mm_hr = float(w_curr.get("rain") or w_curr.get("precipitation") or 0.0)
        w_hourly = w_data.get("hourly", {})
        r1h, r6h, r24h, f1h, f6h = _extract_rain_windows(
            w_hourly.get("time", []),
            w_hourly.get("rain", []) or w_hourly.get("precipitation", []),
            now,
            rain_mm_hr,
        )

        m_curr = m_data.get("current", {})
        current_tide_m = _convert_sea_level_to_mumbai_chart_datum(m_curr.get("sea_level_height_msl"))

        hourly_sea = m_data.get("hourly", {}).get("sea_level_height_msl", [])
        hourly_times = m_data.get("hourly", {}).get("time", [])
        converted_series = [_convert_sea_level_to_mumbai_chart_datum(v) for v in hourly_sea[:24]]

        if converted_series:
            peak_idx = max(range(len(converted_series)), key=lambda i: converted_series[i])
            next_peak_m = converted_series[peak_idx]
            raw_t = hourly_times[peak_idx] if peak_idx < len(hourly_times) else ""
            next_peak_time = f"{raw_t.split('T')[1][:5]} IST" if "T" in raw_t else "Unavailable"
        else:
            next_peak_m = current_tide_m
            next_peak_time = "Unavailable"

        now_hour = now.hour
        if len(converted_series) > now_hour + 1:
            delta = converted_series[now_hour + 1] - converted_series[now_hour]
            if current_tide_m >= settings.tidal_lock_threshold_m:
                trend = "peak"
            elif delta > 0.08:
                trend = "rising"
            elif delta < -0.08:
                trend = "falling"
            else:
                trend = "low"
        else:
            trend = "rising" if current_tide_m > 3.5 else "low"

        data_ts = str(w_curr.get("time") or now.isoformat())
        if len(data_ts) == 16:
            data_ts = f"{data_ts}:00+05:30"
        fetched_at = now.isoformat()

        payload = {
            "rainfallMmHr": round(rain_mm_hr, 1),
            "rainfall1hMm": r1h,
            "rainfall6hMm": r6h,
            "rainfall24hMm": r24h,
            "forecastNext1hMm": f1h,
            "forecastNext6hMm": f6h,
            "tideHeightM": current_tide_m,
            "tideTrend": trend,
            "nextHighTideTime": next_peak_time,
            "nextHighTideHeightM": next_peak_m,
            "tidalLockActive": current_tide_m >= settings.tidal_lock_threshold_m,
            "drainageEfficiencyPct": 85,
            "source": "open-meteo-live",
            "provenance": {
                "status": "live",
                "source": "open-meteo-live",
                "licence": OPEN_METEO_LICENCE,
                "fetchedAt": fetched_at,
                "dataTimestamp": data_ts,
                "ageMinutes": 0,
                "isFallback": False,
                "isSimulated": False,
                "note": "Live Open-Meteo forecast & marine context.",
            },
            "updatedAt": fetched_at,
            "windSpeedKmh": round(float(w_curr.get("wind_speed_10m") or 12.0), 1),
            "humidityPct": int(w_curr.get("relative_humidity_2m") or 78),
        }
        _telemetry_cache[cache_key] = payload
        _last_known_good = dict(payload)
        return dict(payload)
    except Exception:
        if _last_known_good is not None:
            stale = dict(_last_known_good)
            prov = dict(stale["provenance"])
            age = _compute_age_minutes(prov["fetchedAt"], now)
            prov["status"] = "stale"
            prov["ageMinutes"] = age
            prov["isFallback"] = True
            prov["note"] = f"Open-Meteo unreachable; serving stale observation ({age}m old)."
            stale["source"] = "open-meteo-stale"
            stale["provenance"] = prov
            return stale
        return load_monsoon_fallback()


async def resolve_telemetry(
    rainfall_mm_hr: float | None = None,
    tide_height_m: float | None = None,
    drainage_efficiency_pct: float | None = None,
    offline_mode: bool = False,
) -> dict[str, Any]:
    """
    Resolve telemetry from Open-Meteo (or stale/offline fallback) and apply isolated
    What-If simulator overrides without masquerading as live data.
    """
    if offline_mode:
        base = load_monsoon_fallback()
    else:
        base = await fetch_live_mumbai_telemetry()

    simulated = False
    if rainfall_mm_hr is not None:
        r_val = round(max(0.0, min(250.0, rainfall_mm_hr)), 1)
        base["rainfallMmHr"] = r_val
        base["rainfall1hMm"] = r_val
        simulated = True
    if tide_height_m is not None:
        base["tideHeightM"] = round(max(0.5, min(5.5, tide_height_m)), 2)
        base["tidalLockActive"] = base["tideHeightM"] >= settings.tidal_lock_threshold_m
        base["tideTrend"] = "peak" if base["tidalLockActive"] else ("rising" if base["tideHeightM"] >= 3.4 else "low")
        simulated = True
    if drainage_efficiency_pct is not None:
        base["drainageEfficiencyPct"] = int(max(20, min(100, drainage_efficiency_pct)))
        simulated = True

    if simulated:
        prov = dict(base["provenance"])
        base_status = prov.get("status", "live")
        prov["status"] = "simulated"
        prov["isSimulated"] = True
        prov["note"] = (
            f"What-If simulation overrides applied (baseline: {base_status})."
        )
        base["source"] = "simulated"
        base["provenance"] = prov

    return base
