from __future__ import annotations

import json
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any

import httpx
from cachetools import TTLCache

from app.config import settings

IST = timezone(timedelta(hours=5, minutes=30))

# 15-minute TTL cache for Open-Meteo Weather + Marine APIs
_telemetry_cache: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=8, ttl=settings.cache_ttl_seconds)


def load_monsoon_fallback() -> dict[str, Any]:
    path = Path(settings.data_dir) / "monsoon_fallback_snapshot.json"
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        data["source"] = "cached-monsoon-fallback"
        return data
    return {
        "rainfallMmHr": 96.5,
        "rainfall24hMm": 248.0,
        "tideHeightM": 4.68,
        "tideTrend": "peak",
        "nextHighTideTime": "14:25 IST",
        "nextHighTideHeightM": 4.74,
        "tidalLockActive": True,
        "drainageEfficiencyPct": 62,
        "source": "cached-monsoon-fallback",
        "updatedAt": datetime.now(IST).isoformat(),
        "windSpeedKmh": 44.0,
        "humidityPct": 96,
    }


def _convert_sea_level_to_mumbai_chart_datum(sea_level_m: float | None) -> float:
    """
    Open-Meteo Marine returns sea_level_height_msl relative to Mean Sea Level (~0m).
    Mumbai Apollo Bunder Chart Datum adds ~2.55m MSL offset so high spring tides
    read in the standard BMC 3.8m–4.9m range.
    """
    if sea_level_m is None:
        return 3.45
    return round(max(0.8, min(5.3, sea_level_m + 2.55)), 2)


async def fetch_live_mumbai_telemetry() -> dict[str, Any]:
    """Fetch live Open-Meteo Weather & Marine data with 15-min TTL cache and deterministic fallback."""
    cache_key = "mumbai_live_telemetry"
    if cache_key in _telemetry_cache:
        return dict(_telemetry_cache[cache_key])

    weather_url = (
        f"https://api.open-meteo.com/v1/forecast"
        f"?latitude={settings.mumbai_lat}&longitude={settings.mumbai_lng}"
        f"&current=rain,precipitation,relative_humidity_2m,wind_speed_10m"
        f"&hourly=rain,precipitation&forecast_days=1&timezone=Asia%2FKolkata"
    )
    marine_url = (
        f"https://marine-api.open-meteo.com/v1/marine"
        f"?latitude={settings.mumbai_coast_lat}&longitude={settings.mumbai_coast_lng}"
        f"&current=sea_level_height_msl,wave_height"
        f"&hourly=sea_level_height_msl&forecast_days=1&timezone=Asia%2FKolkata"
    )

    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            w_resp, m_resp = await client.get(weather_url), await client.get(marine_url)
            w_resp.raise_for_status()
            m_resp.raise_for_status()
            w_data = w_resp.json()
            m_data = m_resp.json()

        w_curr = w_data.get("current", {})
        rain_mm_hr = float(w_curr.get("rain") or w_curr.get("precipitation") or 0.0)
        hourly_rain = w_data.get("hourly", {}).get("rain", [])
        rain_24h = round(sum(float(x or 0.0) for x in hourly_rain[:24]), 1)

        m_curr = m_data.get("current", {})
        current_tide_m = _convert_sea_level_to_mumbai_chart_datum(m_curr.get("sea_level_height_msl"))

        hourly_sea = m_data.get("hourly", {}).get("sea_level_height_msl", [])
        hourly_times = m_data.get("hourly", {}).get("time", [])
        converted_series = [_convert_sea_level_to_mumbai_chart_datum(v) for v in hourly_sea[:24]]

        if converted_series:
            peak_idx = max(range(len(converted_series)), key=lambda i: converted_series[i])
            next_peak_m = converted_series[peak_idx]
            raw_t = hourly_times[peak_idx] if peak_idx < len(hourly_times) else ""
            next_peak_time = f"{raw_t.split('T')[1][:5]} IST" if "T" in raw_t else "14:20 IST"
        else:
            next_peak_m = current_tide_m
            next_peak_time = "14:20 IST"

        now_hour = datetime.now(IST).hour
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

        payload = {
            "rainfallMmHr": round(rain_mm_hr, 1),
            "rainfall24hMm": rain_24h,
            "tideHeightM": current_tide_m,
            "tideTrend": trend,
            "nextHighTideTime": next_peak_time,
            "nextHighTideHeightM": next_peak_m,
            "tidalLockActive": current_tide_m >= settings.tidal_lock_threshold_m,
            "drainageEfficiencyPct": 85,
            "source": "open-meteo-live",
            "updatedAt": datetime.now(IST).isoformat(),
            "windSpeedKmh": round(float(w_curr.get("wind_speed_10m") or 12.0), 1),
            "humidityPct": int(w_curr.get("relative_humidity_2m") or 78),
        }
        _telemetry_cache[cache_key] = payload
        return dict(payload)
    except Exception:
        return load_monsoon_fallback()


async def resolve_telemetry(
    rainfall_mm_hr: float | None = None,
    tide_height_m: float | None = None,
    drainage_efficiency_pct: float | None = None,
    offline_mode: bool = False,
) -> dict[str, Any]:
    """
    Resolve effective telemetry from live Open-Meteo, offline monsoon fallback,
    and optional Storm Simulator parameter overrides.
    """
    if offline_mode:
        base = load_monsoon_fallback()
    else:
        base = await fetch_live_mumbai_telemetry()

    simulated = False
    if rainfall_mm_hr is not None:
        base["rainfallMmHr"] = round(max(0.0, min(250.0, rainfall_mm_hr)), 1)
        simulated = True
    if tide_height_m is not None:
        base["tideHeightM"] = round(max(0.5, min(5.5, tide_height_m)), 2)
        base["tidalLockActive"] = base["tideHeightM"] >= settings.tidal_lock_threshold_m
        base["tideTrend"] = "peak" if base["tidalLockActive"] else ("rising" if base["tideHeightM"] >= 3.4 else "low")
        simulated = True
    if drainage_efficiency_pct is not None:
        base["drainageEfficiencyPct"] = int(max(20, min(100, drainage_efficiency_pct)))
        simulated = True

    if simulated and not offline_mode:
        base["source"] = "simulated"
    elif simulated and offline_mode:
        base["source"] = "cached-monsoon-fallback"

    return base
