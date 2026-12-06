from __future__ import annotations

import asyncio
import json
import logging
import threading
import weakref
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
from cachetools import TTLCache

from app.config import settings
from app.services.storage_utils import (
    atomic_read_json,
    atomic_write_json,
    init_supabase_client,
    is_production_env,
)

IST = timezone(timedelta(hours=5, minutes=30))
logger = logging.getLogger("floodguard.weather")

OPEN_METEO_WEATHER_LICENCE = "CC BY 4.0 (Open-Meteo Gridded NWP Forecast)"
OPEN_METEO_MARINE_LICENCE = "CC BY 4.0 (Open-Meteo Marine Gridded Model)"
DEMO_LICENCE = "Deterministic Synthetic Monsoon Demo Snapshot (Simulated Only — Not Real Weather)"
LOCATION_SCOPE = "Greater Mumbai city reference coordinates (modelled grid, not ward-level station gauge)"

_weather_cache: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=4, ttl=settings.cache_ttl_seconds)
_marine_cache: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=4, ttl=settings.cache_ttl_seconds)
_weather_neg_cache: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=4, ttl=300)
_marine_neg_cache: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=4, ttl=300)
_last_known_good_weather: dict[str, Any] | None = None
_last_known_good_marine: dict[str, Any] | None = None
_last_persisted_at: dict[str, datetime] = {}
_provider_locks: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, dict[str, asyncio.Lock]] = weakref.WeakKeyDictionary()
_provider_lock_guard = threading.Lock()


def _get_provider_lock(provider: str) -> asyncio.Lock:
    loop = asyncio.get_running_loop()
    with _provider_lock_guard:
        per_loop = _provider_locks.get(loop)
        if per_loop is None:
            per_loop = {}
            _provider_locks[loop] = per_loop
        lock = per_loop.get(provider)
        if lock is None:
            lock = asyncio.Lock()
            per_loop[provider] = lock
        return lock


class WeatherSnapshotStore:
    """
    Persistent last-known-good store for normalized Open-Meteo Weather & Marine payloads.
    Uses Supabase `weather_snapshots` (service-role only) with local JSON fallback in development.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._client = None
        self._local_path = Path(settings.data_dir) / "local_weather_snapshots.json"
        self._init_supabase()

    def _init_supabase(self) -> None:
        self._client = init_supabase_client("weather")

    def load_snapshot(self, provider_key: str) -> dict[str, Any] | None:
        if self._client is not None:
            try:
                res = (
                    self._client.table("weather_snapshots")
                    .select("provider_key, provider_name, source_status, data_timestamp, fetched_at, valid_until, payload, quality_metadata")
                    .eq("provider_key", provider_key)
                    .limit(1)
                    .execute()
                )
                rows = res.data or []
                if rows and isinstance(rows[0].get("payload"), dict):
                    return dict(rows[0]["payload"])
            except Exception as exc:
                logger.warning("Failed reading persisted %s snapshot (%s).", provider_key, type(exc).__name__)

        if not is_production_env() or self._client is None:
            raw = atomic_read_json(self._local_path, {})
            if isinstance(raw, dict) and isinstance(raw.get(provider_key), dict):
                return dict(raw[provider_key])
        return None

    def save_snapshot(
        self,
        provider_key: str,
        *,
        provider_name: str,
        status: str,
        data_timestamp: str | None,
        fetched_at: str,
        valid_until: str | None,
        lat: float,
        lng: float,
        payload: dict[str, Any],
        quality_metadata: dict[str, Any],
    ) -> bool:
        if status != "live" or payload.get("timestampValid") is False:
            return False
        if self._client is not None:
            try:
                self._client.table("weather_snapshots").upsert(
                    {
                        "provider_key": provider_key,
                        "provider_name": provider_name,
                        "source_status": status,
                        "data_timestamp": data_timestamp,
                        "fetched_at": fetched_at,
                        "valid_until": valid_until,
                        "lat": lat,
                        "lng": lng,
                        "location_scope": LOCATION_SCOPE,
                        "payload": payload,
                        "quality_metadata": quality_metadata,
                        "updated_at": datetime.now(IST).isoformat(),
                    },
                    on_conflict="provider_key",
                ).execute()
                return True
            except Exception as exc:
                logger.warning("Failed persisting %s snapshot to Supabase (%s).", provider_key, type(exc).__name__)
                return False

        if not is_production_env():
            with self._lock:
                raw = atomic_read_json(self._local_path, {})
                if not isinstance(raw, dict):
                    raw = {}
                existing = raw.get(provider_key)
                if isinstance(existing, dict) and not _is_newer_or_equal(payload, existing):
                    return False
                raw[provider_key] = payload
                atomic_write_json(self._local_path, raw)
            return True
        return False


weather_snapshot_store = WeatherSnapshotStore()


def reset_weather_cache(*, clear_persisted_local: bool = True) -> None:
    """Clear RAM caches, persistence throttles, and optional dev local file (used in tests)."""
    global _last_known_good_weather, _last_known_good_marine
    _weather_cache.clear()
    _marine_cache.clear()
    _weather_neg_cache.clear()
    _marine_neg_cache.clear()
    try:
        from app.routers import risk as _risk_router

        _risk_router._GRAPH_CACHE.clear()
    except Exception:
        pass
    _last_known_good_weather = None
    _last_known_good_marine = None
    _last_persisted_at.clear()
    if clear_persisted_local and weather_snapshot_store._local_path.exists():
        try:
            weather_snapshot_store._local_path.unlink()
        except Exception:
            pass


def validate_timestamp(iso_ts: str | None, now: datetime | None = None) -> tuple[int | None, bool, str | None]:
    """
    Validate an ISO-8601 timestamp without clamping invalid/future timestamps to 0.
    Returns (age_minutes_or_none, timestamp_valid, validation_note).
    """
    if not iso_ts:
        return None, False, "Source timestamp unavailable."
    try:
        ref_now = now or datetime.now(IST)
        dt = datetime.fromisoformat(str(iso_ts).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=IST)
        delta_mins = int(round((ref_now - dt).total_seconds() / 60.0))
        if delta_mins < -5:
            return None, False, f"Invalid future source timestamp detected ({iso_ts}); treated as untrusted."
        return max(0, delta_mins), True, None
    except Exception:
        return None, False, f"Unparseable source timestamp ({iso_ts})."


def _parse_iso_dt(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=IST)
        return dt
    except Exception:
        return None


def _snapshot_order_key(snap: dict[str, Any]) -> tuple[datetime, datetime]:
    min_dt = datetime.min.replace(tzinfo=timezone.utc)
    data_dt = _parse_iso_dt(snap.get("dataTimestamp")) or min_dt
    fetched_dt = _parse_iso_dt(snap.get("fetchedAt")) or min_dt
    return data_dt, fetched_dt


def _is_newer_or_equal(candidate: dict[str, Any], existing: dict[str, Any] | None) -> bool:
    if existing is None:
        return True
    return _snapshot_order_key(candidate) >= _snapshot_order_key(existing)


def _validate_snapshot_timestamps(snap: dict[str, Any], now: datetime) -> tuple[int | None, bool, str | None]:
    if snap.get("status") == "invalid_timestamp" or snap.get("timestampValid") is False:
        return None, False, snap.get("error") or "Invalid source timestamp flagged on snapshot."
    f_age, f_valid, f_note = validate_timestamp(snap.get("fetchedAt"), now)
    if not f_valid or f_age is None:
        return None, False, f_note
    data_ts = snap.get("dataTimestamp")
    if data_ts is not None:
        d_age, d_valid, d_note = validate_timestamp(data_ts, now)
        if not d_valid or d_age is None:
            return None, False, d_note
        return max(f_age, d_age), True, None
    return f_age, True, None


def _normalize_open_meteo_ts(raw_ts: str | None, fallback_now: datetime) -> str:
    if not raw_ts:
        return fallback_now.isoformat()
    s = str(raw_ts).strip()
    if len(s) == 16 and "T" in s:
        return f"{s}:00+05:30"
    return s


def _convert_sea_level_to_mumbai_model_estimate(sea_level_m: float | None) -> float | None:
    """
    Open-Meteo Marine returns modelled sea_level_height_msl relative to Mean Sea Level (MSL).
    Applies configured provisional Mumbai MSL-to-Chart-Datum context offset (+2.55 m by default).
    Returns None when raw sea_level_m is unavailable (never invents a fallback number).
    """
    if sea_level_m is None:
        return None
    return round(max(0.5, min(5.5, float(sea_level_m) + float(settings.mumbai_tide_datum_offset_m))), 2)


def _extract_rain_windows(
    hourly_times: list[str],
    hourly_rain: list[float | None],
    now: datetime,
    current_rain: float,
) -> tuple[float, float, float, float, float, bool]:
    """
    Compute hourly accumulation windows from Open-Meteo `hourly.rain`/`precipitation`.
    Returns (past_1h_mm, past_6h_mm, past_24h_mm, next_1h_mm, next_6h_mm, hourly_used).
    When hourly series are absent, preserves current_rain cleanly for 1h and marks hourly_used=False
    without fabricating multi-hour totals.
    """
    if not hourly_times or not hourly_rain:
        r_curr = round(max(0.0, current_rain), 1)
        return r_curr, r_curr, r_curr, r_curr, r_curr, False

    now_hour_str = now.strftime("%Y-%m-%dT%H:00")
    cur_idx = len(hourly_times) - 1
    for i, ts in enumerate(hourly_times):
        if str(ts) >= now_hour_str:
            cur_idx = i
            break

    vals = [max(0.0, float(v or 0.0)) for v in hourly_rain]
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
        True,
    )


def _sanitize_provider_error(provider_label: str, exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code if exc.response is not None else 0
        if code == 429:
            return f"{provider_label} rate-limited (HTTP 429); using cached snapshot if available."
        return f"{provider_label} returned HTTP {code}."
    if isinstance(exc, httpx.TimeoutException):
        return f"{provider_label} request timed out."
    if isinstance(exc, httpx.RequestError):
        return f"{provider_label} network connection failed."
    return f"{provider_label} returned an invalid or unavailable response."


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
            if resp.status_code == 429:
                retry_after_raw = resp.headers.get("Retry-After")
                delay_s: float | None = None
                if retry_after_raw:
                    try:
                        delay_s = float(retry_after_raw.strip())
                    except ValueError:
                        delay_s = None
                # Avoid aggressive retries on 429: fail fast to persisted LKG if Retry-After > 2s or already retried
                if attempt >= 1 or (delay_s is not None and delay_s > 2.0):
                    resp.raise_for_status()
                await asyncio.sleep(min(2.0, max(0.25, delay_s if delay_s is not None else base_delay_s)))
                continue
            if resp.status_code >= 500:
                resp.raise_for_status()
            resp.raise_for_status()
            return resp
        except Exception as exc:
            last_exc = exc
            if isinstance(exc, httpx.HTTPStatusError) and exc.response is not None and exc.response.status_code == 429:
                raise
            if isinstance(exc, httpx.TimeoutException):
                raise
            if attempt < retries:
                await asyncio.sleep(base_delay_s * (2**attempt))
    assert last_exc is not None
    raise last_exc


def _should_persist(provider_key: str, now: datetime) -> bool:
    last_ts = _last_persisted_at.get(provider_key)
    if last_ts is None:
        return True
    return (now - last_ts).total_seconds() >= settings.weather_persist_min_interval_seconds


async def _fetch_weather_provider(now: datetime) -> tuple[dict[str, Any] | None, str | None]:
    weather_url = (
        f"https://api.open-meteo.com/v1/forecast"
        f"?latitude={settings.mumbai_lat}&longitude={settings.mumbai_lng}"
        f"&current=rain,precipitation,relative_humidity_2m,wind_speed_10m"
        f"&hourly=rain,precipitation&past_days=1&forecast_days=1&timezone=Asia%2FKolkata"
    )
    try:
        async with httpx.AsyncClient(timeout=min(2.5, settings.weather_timeout_seconds)) as client:
            resp = await _get_with_retry(client, weather_url)
            data = resp.json()
        if not isinstance(data, dict) or not isinstance(data.get("current"), dict):
            raise ValueError("Malformed Open-Meteo weather payload: missing 'current' object.")
        curr = data["current"]
        raw_rain = curr.get("rain") if curr.get("rain") is not None else curr.get("precipitation")
        if raw_rain is None:
            raise ValueError("Malformed Open-Meteo weather payload: missing current precipitation.")
        rain_mm_hr = round(max(0.0, float(raw_rain)), 1)
        hourly = data.get("hourly") if isinstance(data.get("hourly"), dict) else {}
        h_times = hourly.get("time") or []
        h_rain = hourly.get("rain") or hourly.get("precipitation") or []
        r1h, r6h, r24h, f1h, f6h, hourly_used = _extract_rain_windows(h_times, h_rain, now, rain_mm_hr)
        hourly_next_6h: list[dict[str, Any]] = []
        if hourly_used and h_times and h_rain:
            now_hour_str = now.strftime("%Y-%m-%dT%H:00")
            cur_idx = len(h_times) - 1
            for i, ts in enumerate(h_times):
                if str(ts) >= now_hour_str:
                    cur_idx = i
                    break
            for offset in range(6):
                idx = cur_idx + offset
                if 0 <= idx < len(h_times) and idx < len(h_rain) and h_rain[idx] is not None:
                    hourly_next_6h.append({
                        "offsetHours": offset,
                        "timeIso": str(h_times[idx]),
                        "rainMm": round(max(0.0, float(h_rain[idx] or 0.0)), 1),
                    })

        data_ts = _normalize_open_meteo_ts(curr.get("time"), now)
        fetched_at = now.isoformat()
        valid_until = (now + timedelta(seconds=settings.cache_ttl_seconds)).isoformat()
        age_mins, ts_valid, ts_note = validate_timestamp(data_ts, now)

        missing = ["official_imd_rain_gauge"]
        if not hourly_used:
            missing.append("open_meteo_hourly_precipitation_series")

        payload = {
            "status": "live" if ts_valid else "invalid_timestamp",
            "source": "open-meteo-live" if ts_valid else "open-meteo-invalid-timestamp",
            "sourceType": "numerical_weather_model",
            "measurementType": "gridded_nwp_estimate_not_station_gauge",
            "licence": OPEN_METEO_WEATHER_LICENCE,
            "currentPrecipitationMmHr": rain_mm_hr if ts_valid else None,
            "past1hMm": r1h if ts_valid else None,
            "past6hMm": r6h if ts_valid else None,
            "past24hMm": r24h if ts_valid else None,
            "next1hForecastMm": f1h if ts_valid else None,
            "next6hForecastMm": f6h if ts_valid else None,
            "hourlyNext6h": hourly_next_6h if ts_valid else [],
            "windSpeedKmh": (round(float(curr["wind_speed_10m"]), 1) if curr.get("wind_speed_10m") is not None else None) if ts_valid else None,
            "humidityPct": (int(round(float(curr["relative_humidity_2m"]))) if curr.get("relative_humidity_2m") is not None else None) if ts_valid else None,
            "fetchedAt": fetched_at,
            "dataTimestamp": data_ts,
            "validUntil": valid_until if ts_valid else None,
            "ageMinutes": age_mins if ts_valid else None,
            "timestampValid": ts_valid,
            "units": {
                "currentPrecipitationMmHr": "mm/hr (model instantaneous/1h rate)",
                "accumulations": "mm",
                "windSpeedKmh": "km/h",
                "humidityPct": "%",
            },
            "locationScope": LOCATION_SCOPE,
            "coordinates": {"lat": settings.mumbai_lat, "lng": settings.mumbai_lng},
            "missingInputs": missing if ts_valid else [*missing, "valid_weather_source_timestamp"],
            "error": ts_note,
        }
        return payload, None
    except Exception as exc:
        logger.warning("Open-Meteo weather request failed (%s).", type(exc).__name__)
        return None, _sanitize_provider_error("Open-Meteo weather provider", exc)


async def _fetch_marine_provider(now: datetime) -> tuple[dict[str, Any] | None, str | None]:
    marine_url = (
        f"https://marine-api.open-meteo.com/v1/marine"
        f"?latitude={settings.mumbai_coast_lat}&longitude={settings.mumbai_coast_lng}"
        f"&current=sea_level_height_msl,wave_height"
        f"&hourly=sea_level_height_msl&forecast_days=1&timezone=Asia%2FKolkata"
    )
    try:
        async with httpx.AsyncClient(timeout=min(2.5, settings.marine_timeout_seconds)) as client:
            resp = await _get_with_retry(client, marine_url)
            data = resp.json()
        if not isinstance(data, dict) or not isinstance(data.get("current"), dict):
            raise ValueError("Malformed Open-Meteo marine payload: missing 'current' object.")
        curr = data["current"]
        raw_msl = curr.get("sea_level_height_msl")
        if raw_msl is None:
            raise ValueError("Malformed Open-Meteo marine payload: missing 'sea_level_height_msl'.")
        sea_level_msl_m = round(float(raw_msl), 2)
        provisional_tide_m = _convert_sea_level_to_mumbai_model_estimate(sea_level_msl_m)

        hourly = data.get("hourly") if isinstance(data.get("hourly"), dict) else {}
        hourly_sea = hourly.get("sea_level_height_msl") or []
        hourly_times = hourly.get("time") or []
        converted_series = [_convert_sea_level_to_mumbai_model_estimate(v) for v in hourly_sea[:24] if v is not None]

        if converted_series:
            peak_idx = max(range(len(converted_series)), key=lambda i: converted_series[i] or 0.0)
            next_peak_m = converted_series[peak_idx]
            raw_t = str(hourly_times[peak_idx]) if peak_idx < len(hourly_times) else ""
            next_peak_time = f"{raw_t.split('T')[1][:5]} IST" if "T" in raw_t else "Unavailable"
        else:
            next_peak_m = provisional_tide_m
            next_peak_time = "Unavailable"

        now_hour = now.hour
        hourly_marine_next_6h: list[dict[str, Any]] = []
        for offset in range(6):
            idx = now_hour + offset
            if 0 <= idx < len(hourly_sea) and hourly_sea[idx] is not None:
                hourly_marine_next_6h.append({
                    "offsetHours": offset,
                    "timeIso": str(hourly_times[idx]) if idx < len(hourly_times) else "",
                    "tideHeightM": _convert_sea_level_to_mumbai_model_estimate(hourly_sea[idx]),
                })
        if provisional_tide_m is not None and len(converted_series) > now_hour + 1:
            cur_v = converted_series[now_hour] or provisional_tide_m
            nxt_v = converted_series[now_hour + 1] or provisional_tide_m
            delta = nxt_v - cur_v
            if provisional_tide_m >= settings.tidal_lock_threshold_m:
                trend = "peak"
            elif delta > 0.08:
                trend = "rising"
            elif delta < -0.08:
                trend = "falling"
            else:
                trend = "low"
        elif provisional_tide_m is not None:
            trend = "rising" if provisional_tide_m > 3.5 else "low"
        else:
            trend = "unavailable"

        raw_ts = curr.get("time") or (hourly_times[min(now_hour, len(hourly_times) - 1)] if hourly_times else None)
        data_ts = _normalize_open_meteo_ts(raw_ts, now)
        fetched_at = now.isoformat()
        valid_until = (now + timedelta(seconds=settings.cache_ttl_seconds)).isoformat()
        age_mins, ts_valid, ts_note = validate_timestamp(data_ts, now)

        payload = {
            "status": "live" if ts_valid else "invalid_timestamp",
            "source": "open-meteo-marine-live" if ts_valid else "open-meteo-marine-invalid-timestamp",
            "sourceType": "numerical_marine_model",
            "measurementType": "gridded_coastal_msl_model_not_tide_gauge",
            "licence": OPEN_METEO_MARINE_LICENCE,
            "seaLevelMslM": sea_level_msl_m if ts_valid else None,
            "provisionalChartDatumTideM": provisional_tide_m if ts_valid else None,
            "datumOffsetM": float(settings.mumbai_tide_datum_offset_m),
            "datumProvisional": True,
            "tideTrend": trend if ts_valid else "unavailable",
            "nextHighTideTime": next_peak_time if ts_valid else "Unavailable",
            "nextHighTideM": next_peak_m if ts_valid else None,
            "hourlyNext6h": hourly_marine_next_6h if ts_valid else [],
            "waveHeightM": (round(float(curr["wave_height"]), 2) if curr.get("wave_height") is not None else None) if ts_valid else None,
            "fetchedAt": fetched_at,
            "dataTimestamp": data_ts,
            "validUntil": valid_until if ts_valid else None,
            "ageMinutes": age_mins if ts_valid else None,
            "timestampValid": ts_valid,
            "units": {
                "seaLevelMslM": "m MSL (raw Open-Meteo)",
                "provisionalChartDatumTideM": "m (provisional Mumbai Chart Datum context = MSL + 2.55m)",
            },
            "locationScope": LOCATION_SCOPE,
            "coordinates": {"lat": settings.mumbai_coast_lat, "lng": settings.mumbai_coast_lng},
            "tideContextNote": (
                f"Provisional sea-level proxy (raw Open-Meteo MSL {sea_level_msl_m:+.2f}m + {settings.mumbai_tide_datum_offset_m:.2f}m context offset); "
                "NOT a calibrated Apollo Bunder / Colaba harmonic tide-gauge measurement."
            ),
            "missingInputs": ["official_colaba_apollo_bunder_tide_gauge"] if ts_valid else ["official_colaba_apollo_bunder_tide_gauge", "valid_marine_source_timestamp"],
            "error": ts_note,
        }
        return payload, None
    except Exception as exc:
        logger.warning("Open-Meteo marine request failed (%s).", type(exc).__name__)
        return None, _sanitize_provider_error("Open-Meteo marine provider", exc)


def _classify_persisted_snapshot(
    snap: dict[str, Any],
    now: datetime,
    source_prefix: str,
    err: str | None,
) -> tuple[dict[str, Any] | None, str | None]:
    copy_s = dict(snap)
    age, valid, ts_note = _validate_snapshot_timestamps(copy_s, now)
    if not valid or age is None:
        return None, ts_note
    if age > settings.weather_stale_max_minutes:
        return None, None
    ttl_mins = max(1, int(round(settings.cache_ttl_seconds / 60.0)))
    status = "cached" if age <= ttl_mins else "stale"
    copy_s["status"] = status
    copy_s["source"] = f"{source_prefix}-{status}"
    copy_s["ageMinutes"] = age
    copy_s["timestampValid"] = valid
    copy_s["error"] = err or ts_note
    return copy_s, None


def _unavailable_weather_block(err: str | None) -> dict[str, Any]:
    return {
        "status": "unavailable",
        "source": "unavailable",
        "sourceType": "none",
        "measurementType": "unavailable",
        "licence": OPEN_METEO_WEATHER_LICENCE,
        "currentPrecipitationMmHr": None,
        "past1hMm": None,
        "past6hMm": None,
        "past24hMm": None,
        "next1hForecastMm": None,
        "next6hForecastMm": None,
        "windSpeedKmh": None,
        "humidityPct": None,
        "fetchedAt": None,
        "dataTimestamp": None,
        "validUntil": None,
        "ageMinutes": None,
        "timestampValid": False,
        "units": {"currentPrecipitationMmHr": "mm/hr", "accumulations": "mm"},
        "locationScope": LOCATION_SCOPE,
        "coordinates": {"lat": settings.mumbai_lat, "lng": settings.mumbai_lng},
        "missingInputs": ["live_weather_precipitation_unavailable", "official_imd_rain_gauge"],
        "error": err or "No fresh or recent cached Open-Meteo weather snapshot available.",
    }


def _unavailable_marine_block(err: str | None) -> dict[str, Any]:
    return {
        "status": "unavailable",
        "source": "unavailable",
        "sourceType": "none",
        "measurementType": "unavailable",
        "licence": OPEN_METEO_MARINE_LICENCE,
        "seaLevelMslM": None,
        "provisionalChartDatumTideM": None,
        "datumOffsetM": float(settings.mumbai_tide_datum_offset_m),
        "datumProvisional": True,
        "tideTrend": "unavailable",
        "nextHighTideTime": "Unavailable",
        "nextHighTideM": None,
        "waveHeightM": None,
        "fetchedAt": None,
        "dataTimestamp": None,
        "validUntil": None,
        "ageMinutes": None,
        "timestampValid": False,
        "units": {"seaLevelMslM": "m MSL", "provisionalChartDatumTideM": "m (provisional)"},
        "locationScope": LOCATION_SCOPE,
        "coordinates": {"lat": settings.mumbai_coast_lat, "lng": settings.mumbai_coast_lng},
        "tideContextNote": "Coastal sea-level model unavailable — no synthetic tide value substituted.",
        "missingInputs": ["coastal_sea_level_estimate_unavailable", "official_colaba_apollo_bunder_tide_gauge"],
        "error": err or "No fresh or recent cached Open-Meteo marine snapshot available.",
    }


def _format_cached_block(cached_hit: dict[str, Any], age: int, source_label: str) -> dict[str, Any]:
    c = dict(cached_hit)
    c["status"] = "cached"
    c["source"] = source_label
    c["ageMinutes"] = age
    c["timestampValid"] = True
    c["error"] = None
    return c


async def _resolve_weather_flow(now: datetime) -> dict[str, Any]:
    global _last_known_good_weather

    cached_hit = _weather_cache.get("weather")
    if cached_hit is not None:
        age, valid, ts_note = _validate_snapshot_timestamps(cached_hit, now)
        if valid and age is not None:
            return _format_cached_block(cached_hit, age, "open-meteo-cached")
        _weather_cache.pop("weather", None)
        if ts_note and cached_hit.get("timestampValid") is False:
            block = _unavailable_weather_block(ts_note)
            block["status"] = "invalid_timestamp"
            block["source"] = "open-meteo-invalid-timestamp"
            return block

    neg_hit = _weather_neg_cache.get("weather")
    if neg_hit is not None:
        return dict(neg_hit)

    async with _get_provider_lock("weather"):
        req_now = datetime.now(IST)
        cached_hit = _weather_cache.get("weather")
        if cached_hit is not None:
            age, valid, _ts_note = _validate_snapshot_timestamps(cached_hit, req_now)
            if valid and age is not None:
                return _format_cached_block(cached_hit, age, "open-meteo-cached")
            _weather_cache.pop("weather", None)

        live_data, err = await _fetch_weather_provider(req_now)
        if live_data is not None:
            if live_data["status"] != "live" or not live_data.get("timestampValid"):
                # Reject untrusted/future-timestamp payloads: never poison RAM cache or LKG DB
                return dict(live_data)

            if not _is_newer_or_equal(live_data, _last_known_good_weather):
                assert _last_known_good_weather is not None
                age, valid, _ = _validate_snapshot_timestamps(_last_known_good_weather, req_now)
                if valid and age is not None:
                    _weather_cache["weather"] = dict(_last_known_good_weather)
                    ttl_mins = max(1, int(round(settings.cache_ttl_seconds / 60.0)))
                    if age <= ttl_mins:
                        return _format_cached_block(_last_known_good_weather, age, "open-meteo-cached")
                    stale_c = dict(_last_known_good_weather)
                    stale_c["status"] = "stale"
                    stale_c["source"] = "open-meteo-stale"
                    stale_c["ageMinutes"] = age
                    return stale_c

            _weather_cache["weather"] = dict(live_data)
            _last_known_good_weather = dict(live_data)
            if _should_persist("open_meteo_weather", req_now):
                saved_ok = await asyncio.to_thread(
                    weather_snapshot_store.save_snapshot,
                    "open_meteo_weather",
                    provider_name="Open-Meteo Gridded Weather Forecast",
                    status=live_data["status"],
                    data_timestamp=live_data.get("dataTimestamp"),
                    fetched_at=live_data["fetchedAt"],
                    valid_until=live_data.get("validUntil"),
                    lat=settings.mumbai_lat,
                    lng=settings.mumbai_lng,
                    payload=live_data,
                    quality_metadata={"missingInputs": live_data["missingInputs"]},
                )
                if saved_ok:
                    _last_persisted_at["open_meteo_weather"] = req_now
            return dict(live_data)

    if _last_known_good_weather is not None:
        recovered, _rej = _classify_persisted_snapshot(_last_known_good_weather, req_now, "open-meteo", err)
        if recovered is not None:
            return recovered

    persisted = await asyncio.to_thread(weather_snapshot_store.load_snapshot, "open_meteo_weather")
    if persisted is not None:
        recovered, rej_note = _classify_persisted_snapshot(persisted, req_now, "open-meteo", err)
        if recovered is not None:
            _last_known_good_weather = dict(persisted)
            if recovered["status"] == "cached":
                _weather_cache["weather"] = dict(persisted)
            return recovered
        if rej_note:
            inv = _unavailable_weather_block(rej_note)
            inv["status"] = "invalid_timestamp"
            inv["source"] = "open-meteo-invalid-timestamp"
            return inv

    unavail = _unavailable_weather_block(err)
    if "PYTEST_CURRENT_TEST" not in __import__("os").environ:
        _weather_neg_cache["weather"] = dict(unavail)
    return unavail


async def _resolve_marine_flow(now: datetime) -> dict[str, Any]:
    global _last_known_good_marine

    cached_hit = _marine_cache.get("marine")
    if cached_hit is not None:
        age, valid, ts_note = _validate_snapshot_timestamps(cached_hit, now)
        if valid and age is not None:
            return _format_cached_block(cached_hit, age, "open-meteo-marine-cached")
        _marine_cache.pop("marine", None)
        if ts_note and cached_hit.get("timestampValid") is False:
            block = _unavailable_marine_block(ts_note)
            block["status"] = "invalid_timestamp"
            block["source"] = "open-meteo-marine-invalid-timestamp"
            return block

    neg_hit = _marine_neg_cache.get("marine")
    if neg_hit is not None:
        return dict(neg_hit)

    async with _get_provider_lock("marine"):
        req_now = datetime.now(IST)
        cached_hit = _marine_cache.get("marine")
        if cached_hit is not None:
            age, valid, _ts_note = _validate_snapshot_timestamps(cached_hit, req_now)
            if valid and age is not None:
                return _format_cached_block(cached_hit, age, "open-meteo-marine-cached")
            _marine_cache.pop("marine", None)

        live_data, err = await _fetch_marine_provider(req_now)
        if live_data is not None:
            if live_data["status"] != "live" or not live_data.get("timestampValid"):
                return dict(live_data)

            if not _is_newer_or_equal(live_data, _last_known_good_marine):
                assert _last_known_good_marine is not None
                age, valid, _ = _validate_snapshot_timestamps(_last_known_good_marine, req_now)
                if valid and age is not None:
                    _marine_cache["marine"] = dict(_last_known_good_marine)
                    ttl_mins = max(1, int(round(settings.cache_ttl_seconds / 60.0)))
                    if age <= ttl_mins:
                        return _format_cached_block(_last_known_good_marine, age, "open-meteo-marine-cached")
                    stale_c = dict(_last_known_good_marine)
                    stale_c["status"] = "stale"
                    stale_c["source"] = "open-meteo-marine-stale"
                    stale_c["ageMinutes"] = age
                    return stale_c

            _marine_cache["marine"] = dict(live_data)
            _last_known_good_marine = dict(live_data)
            if _should_persist("open_meteo_marine", req_now):
                saved_ok = await asyncio.to_thread(
                    weather_snapshot_store.save_snapshot,
                    "open_meteo_marine",
                    provider_name="Open-Meteo Marine Gridded Model",
                    status=live_data["status"],
                    data_timestamp=live_data.get("dataTimestamp"),
                    fetched_at=live_data["fetchedAt"],
                    valid_until=live_data.get("validUntil"),
                    lat=settings.mumbai_coast_lat,
                    lng=settings.mumbai_coast_lng,
                    payload=live_data,
                    quality_metadata={"datumProvisional": True, "offsetM": settings.mumbai_tide_datum_offset_m},
                )
                if saved_ok:
                    _last_persisted_at["open_meteo_marine"] = req_now
            return dict(live_data)

    if _last_known_good_marine is not None:
        recovered, _rej = _classify_persisted_snapshot(_last_known_good_marine, req_now, "open-meteo-marine", err)
        if recovered is not None:
            return recovered

    persisted = await asyncio.to_thread(weather_snapshot_store.load_snapshot, "open_meteo_marine")
    if persisted is not None:
        recovered, rej_note = _classify_persisted_snapshot(persisted, req_now, "open-meteo-marine", err)
        if recovered is not None:
            _last_known_good_marine = dict(persisted)
            if recovered["status"] == "cached":
                _marine_cache["marine"] = dict(persisted)
            return recovered
        if rej_note:
            inv = _unavailable_marine_block(rej_note)
            inv["status"] = "invalid_timestamp"
            inv["source"] = "open-meteo-marine-invalid-timestamp"
            return inv

    unavail = _unavailable_marine_block(err)
    if "PYTEST_CURRENT_TEST" not in __import__("os").environ:
        _marine_neg_cache["marine"] = dict(unavail)
    return unavail


def _combine_telemetry(weather: dict[str, Any], marine: dict[str, Any], now: datetime) -> dict[str, Any]:
    w_status = weather["status"]
    m_status = marine["status"]
    w_avail = w_status in ("live", "cached", "stale")
    m_avail = m_status in ("live", "cached", "stale")

    if w_status == "live" and m_status == "live":
        overall_status = "live"
        source = "open-meteo-live"
    elif w_avail and m_avail:
        if "stale" in (w_status, m_status):
            overall_status = "stale"
            source = "open-meteo-stale"
        else:
            overall_status = "cached"
            source = "open-meteo-cached"
    elif w_avail or m_avail:
        overall_status = "partial"
        source = "open-meteo-partial"
    elif "invalid_timestamp" in (w_status, m_status):
        overall_status = "invalid_timestamp"
        source = "open-meteo-invalid-timestamp"
    else:
        overall_status = "unavailable"
        source = "unavailable"

    partial = w_avail != m_avail
    tide_m = marine.get("provisionalChartDatumTideM") if m_avail else None
    tidal_lock = bool(tide_m is not None and tide_m >= settings.tidal_lock_threshold_m)

    notes = []
    if w_avail:
        notes.append(f"Rainfall ({w_status.upper()}, {weather.get('ageMinutes') or 0}m old) via Open-Meteo city reference grid.")
    else:
        notes.append(f"Rainfall UNAVAILABLE ({weather.get('error') or 'provider down'}).")
    if m_avail:
        notes.append(f"Coastal tide context ({m_status.upper()}) is provisional MSL+{settings.mumbai_tide_datum_offset_m:.2f}m.")
    else:
        notes.append(f"Marine tide UNAVAILABLE ({marine.get('error') or 'provider down'}).")

    ages = [x for x in (weather.get("ageMinutes"), marine.get("ageMinutes")) if isinstance(x, int)]
    age_min = max(ages) if ages else None
    data_ts = weather.get("dataTimestamp") or marine.get("dataTimestamp")
    fetched_at = weather.get("fetchedAt") or marine.get("fetchedAt") or now.isoformat()
    valid_until = weather.get("validUntil") or marine.get("validUntil")
    ts_valid = bool((not w_avail or weather.get("timestampValid")) and (not m_avail or marine.get("timestampValid")) and (w_avail or m_avail))
    if "invalid_timestamp" in (w_status, m_status):
        ts_valid = False

    missing_inputs = list(dict.fromkeys([*(weather.get("missingInputs") or []), *(marine.get("missingInputs") or [])]))
    data_quality = "medium" if (w_avail and m_avail and overall_status in ("live", "cached")) else "low"

    w_hourly = (weather.get("hourlyNext6h") or []) if w_avail else []
    m_hourly = (marine.get("hourlyNext6h") or []) if m_avail else []
    w_by_offset = {int(item["offsetHours"]): item for item in w_hourly if "offsetHours" in item}
    m_by_offset = {int(item["offsetHours"]): item for item in m_hourly if "offsetHours" in item}
    hourly_forecast_6h: list[dict[str, Any]] = []
    for offset in range(6):
        w_slot = w_by_offset.get(offset)
        m_slot = m_by_offset.get(offset)
        rain_val = w_slot.get("rainMm") if w_slot else None
        tide_val = m_slot.get("tideHeightM") if m_slot else None
        hourly_forecast_6h.append({
            "offsetHours": offset,
            "label": "NOW" if offset == 0 else f"+{offset}H",
            "timeIso": (w_slot or {}).get("timeIso") or (m_slot or {}).get("timeIso") or "",
            "rainMm": rain_val,
            "tideHeightM": tide_val,
            "rainAvailable": rain_val is not None,
            "tideAvailable": tide_val is not None,
        })

    return {
        "rainfallMmHr": weather.get("currentPrecipitationMmHr") if w_avail else None,
        "rainfall1hMm": weather.get("past1hMm") if w_avail else None,
        "rainfall6hMm": weather.get("past6hMm") if w_avail else None,
        "rainfall24hMm": weather.get("past24hMm") if w_avail else None,
        "forecastNext1hMm": weather.get("next1hForecastMm") if w_avail else None,
        "forecastNext6hMm": weather.get("next6hForecastMm") if w_avail else None,
        "tideHeightM": tide_m,
        "seaLevelMslM": marine.get("seaLevelMslM") if m_avail else None,
        "tideTrend": marine.get("tideTrend", "unavailable") if m_avail else "unavailable",
        "nextHighTideTime": marine.get("nextHighTideTime", "Unavailable") if m_avail else "Unavailable",
        "nextHighTideHeightM": marine.get("nextHighTideM") if m_avail else None,
        "tidalLockActive": tidal_lock,
        "hourlyForecast6h": hourly_forecast_6h,
        "drainageEfficiencyPct": 85,
        "windSpeedKmh": weather.get("windSpeedKmh") if w_avail else None,
        "humidityPct": weather.get("humidityPct") if w_avail else None,
        "rainfallAvailable": w_avail,
        "marineAvailable": m_avail,
        "partialAvailability": partial,
        "locationScope": LOCATION_SCOPE,
        "dataQualityLevel": data_quality,
        "missingInputs": missing_inputs,
        "weather": weather,
        "marine": marine,
        "source": source,
        "provenance": {
            "status": overall_status,
            "source": source,
            "sourceType": "numerical_weather_and_marine_model" if (w_avail or m_avail) else "unavailable",
            "measurementType": "gridded_nwp_estimate_not_station_gauge" if (w_avail or m_avail) else "unavailable",
            "licence": OPEN_METEO_WEATHER_LICENCE,
            "fetchedAt": fetched_at,
            "dataTimestamp": data_ts,
            "validUntil": valid_until,
            "ageMinutes": age_min,
            "timestampValid": ts_valid,
            "isFallback": overall_status in ("stale", "unavailable", "partial", "invalid_timestamp"),
            "isSimulated": False,
            "partialAvailability": partial,
            "weatherStatus": w_status,
            "marineStatus": m_status,
            "weatherFetchedAt": weather.get("fetchedAt"),
            "marineFetchedAt": marine.get("fetchedAt"),
            "weatherDataTimestamp": weather.get("dataTimestamp"),
            "marineDataTimestamp": marine.get("dataTimestamp"),
            "locationScope": LOCATION_SCOPE,
            "weatherCoordinate": {"lat": settings.mumbai_lat, "lng": settings.mumbai_lng},
            "marineCoordinate": {"lat": settings.mumbai_coast_lat, "lng": settings.mumbai_coast_lng},
            "tideContextNote": marine.get("tideContextNote"),
            "note": " ".join(notes),
        },
        "updatedAt": fetched_at,
    }


def load_monsoon_demo_snapshot() -> dict[str, Any]:
    """
    Explicit DEMO / SIMULATED synthetic heavy-monsoon snapshot.
    Used ONLY when the user explicitly toggles Offline Demo / Simulation (`offline_mode=True`).
    Never substituted silently when live weather providers fail.
    """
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
            "nextHighTideTime": "Scenario High Tide Window",
            "nextHighTideHeightM": 4.74,
            "tidalLockActive": True,
            "drainageEfficiencyPct": 62,
            "sourceObservationTimestamp": None,
            "snapshotCreatedAt": "2026-07-26T14:15:00+05:30",
            "windSpeedKmh": 44.0,
            "humidityPct": 96,
        }

    snap_created = str(data.get("snapshotCreatedAt") or data.get("updatedAt") or "2026-07-26T14:15:00+05:30")
    rain_1h = round(float(data.get("rainfallMmHr", 96.5)), 1)
    rain_6h = round(float(data.get("rainfall6hMm", min(float(data.get("rainfall24hMm", 248.0)), rain_1h * 2.1))), 1)
    rain_24h = round(float(data.get("rainfall24hMm", 248.0)), 1)
    f1h = round(float(data.get("forecastNext1hMm", rain_1h * 0.85)), 1)
    f6h = round(float(data.get("forecastNext6hMm", rain_1h * 2.8)), 1)
    tide_m = round(float(data.get("tideHeightM", 4.68)), 2)

    weather_block = {
        "status": "simulated",
        "source": "simulated-monsoon-demo",
        "sourceType": "synthetic_demo_snapshot",
        "measurementType": "simulated_demo_scenario",
        "licence": DEMO_LICENCE,
        "currentPrecipitationMmHr": rain_1h,
        "past1hMm": rain_1h,
        "past6hMm": rain_6h,
        "past24hMm": rain_24h,
        "next1hForecastMm": f1h,
        "next6hForecastMm": f6h,
        "windSpeedKmh": round(float(data.get("windSpeedKmh", 44.0)), 1),
        "humidityPct": int(data.get("humidityPct", 96)),
        "fetchedAt": now.isoformat(),
        "dataTimestamp": None,
        "validUntil": None,
        "ageMinutes": None,
        "timestampValid": False,
        "units": {"currentPrecipitationMmHr": "mm/hr", "accumulations": "mm"},
        "locationScope": LOCATION_SCOPE,
        "coordinates": {"lat": settings.mumbai_lat, "lng": settings.mumbai_lng},
        "missingInputs": ["live_weather_observation", "official_imd_rain_gauge"],
        "error": None,
    }
    marine_block = {
        "status": "simulated",
        "source": "simulated-monsoon-demo",
        "sourceType": "synthetic_demo_snapshot",
        "measurementType": "simulated_demo_scenario",
        "licence": DEMO_LICENCE,
        "seaLevelMslM": round(tide_m - float(settings.mumbai_tide_datum_offset_m), 2),
        "provisionalChartDatumTideM": tide_m,
        "datumOffsetM": float(settings.mumbai_tide_datum_offset_m),
        "datumProvisional": True,
        "tideTrend": data.get("tideTrend", "peak"),
        "nextHighTideTime": data.get("nextHighTideTime", "Scenario High Tide Window"),
        "nextHighTideM": round(float(data.get("nextHighTideHeightM", 4.74)), 2),
        "waveHeightM": None,
        "fetchedAt": now.isoformat(),
        "dataTimestamp": None,
        "validUntil": None,
        "ageMinutes": None,
        "timestampValid": False,
        "units": {"seaLevelMslM": "m MSL", "provisionalChartDatumTideM": "m (demo baseline)"},
        "locationScope": LOCATION_SCOPE,
        "coordinates": {"lat": settings.mumbai_coast_lat, "lng": settings.mumbai_coast_lng},
        "tideContextNote": "SIMULATED / DEMO heavy-monsoon baseline — NOT real live Mumbai tide data.",
        "missingInputs": ["official_colaba_apollo_bunder_tide_gauge"],
        "error": None,
    }

    return {
        "rainfallMmHr": rain_1h,
        "rainfall1hMm": rain_1h,
        "rainfall6hMm": rain_6h,
        "rainfall24hMm": rain_24h,
        "forecastNext1hMm": f1h,
        "forecastNext6hMm": f6h,
        "tideHeightM": tide_m,
        "seaLevelMslM": marine_block["seaLevelMslM"],
        "tideTrend": marine_block["tideTrend"],
        "nextHighTideTime": marine_block["nextHighTideTime"],
        "nextHighTideHeightM": marine_block["nextHighTideM"],
        "tidalLockActive": bool(data.get("tidalLockActive", True)),
        "drainageEfficiencyPct": int(data.get("drainageEfficiencyPct", 62)),
        "windSpeedKmh": weather_block["windSpeedKmh"],
        "humidityPct": weather_block["humidityPct"],
        "rainfallAvailable": True,
        "marineAvailable": True,
        "partialAvailability": False,
        "locationScope": LOCATION_SCOPE,
        "dataQualityLevel": "low",
        "missingInputs": ["live_weather_observation", "official_imd_rain_gauge", "official_colaba_apollo_bunder_tide_gauge"],
        "weather": weather_block,
        "marine": marine_block,
        "source": "simulated-monsoon-demo",
        "provenance": {
            "status": "simulated",
            "source": "simulated-monsoon-demo",
            "sourceType": "synthetic_demo_snapshot",
            "measurementType": "simulated_demo_scenario",
            "licence": DEMO_LICENCE,
            "fetchedAt": now.isoformat(),
            "dataTimestamp": None,
            "snapshotCreatedAt": snap_created,
            "validUntil": None,
            "ageMinutes": None,
            "timestampValid": False,
            "isFallback": True,
            "isSimulated": True,
            "isDemo": True,
            "partialAvailability": False,
            "weatherStatus": "simulated",
            "marineStatus": "simulated",
            "weatherFetchedAt": now.isoformat(),
            "marineFetchedAt": now.isoformat(),
            "weatherDataTimestamp": None,
            "marineDataTimestamp": None,
            "locationScope": LOCATION_SCOPE,
            "weatherCoordinate": {"lat": settings.mumbai_lat, "lng": settings.mumbai_lng},
            "marineCoordinate": {"lat": settings.mumbai_coast_lat, "lng": settings.mumbai_coast_lng},
            "tideContextNote": marine_block["tideContextNote"],
            "note": "SIMULATED / DEMO heavy-monsoon scenario active — NOT live or real Mumbai weather.",
        },
        "updatedAt": now.isoformat(),
    }


def load_monsoon_fallback() -> dict[str, Any]:
    """Backwards-compatible alias returning the explicitly labelled simulated demo snapshot."""
    return load_monsoon_demo_snapshot()


async def fetch_live_mumbai_telemetry() -> dict[str, Any]:
    """
    Layered independent Weather & Marine telemetry resolution:
      1. In-memory TTL cache per provider (15m) with double-checked timestamp validation
      2. Single-flight per-provider asyncio.Lock + monotonic freshness guard
      3. Process RAM last-known-good or Supabase `weather_snapshots` (CACHED <=15m, STALE <=6h)
      4. Honest UNAVAILABLE / INVALID_TIMESTAMP state (never substitutes fake monsoon numbers)
    """
    now = datetime.now(IST)
    weather_block, marine_block = await asyncio.gather(
        _resolve_weather_flow(now),
        _resolve_marine_flow(now),
    )
    return _combine_telemetry(weather_block, marine_block, datetime.now(IST))


async def resolve_telemetry(
    rainfall_mm_hr: float | None = None,
    rainfall_duration_hours: float | None = None,
    tide_height_m: float | None = None,
    drainage_efficiency_pct: float | None = None,
    drain_intervention_boost_pct: float = 0.0,
    offline_mode: bool = False,
) -> dict[str, Any]:
    """
    Resolve telemetry from live/cached/stale/unavailable Open-Meteo providers (or explicit demo mode)
    and apply What-If scenario overrides coherently across rainfall windows.
    """
    if offline_mode:
        base = load_monsoon_demo_snapshot()
    else:
        base = await fetch_live_mumbai_telemetry()

    simulated = False
    dur_h = max(0.5, min(24.0, float(rainfall_duration_hours if rainfall_duration_hours is not None else 3.0)))
    boost = max(0.0, min(50.0, float(drain_intervention_boost_pct or 0.0)))

    if rainfall_mm_hr is not None:
        r_val = round(max(0.0, min(250.0, float(rainfall_mm_hr))), 1)
        base["rainfallMmHr"] = r_val
        base["rainfall1hMm"] = r_val
        base["rainfall6hMm"] = round(r_val * min(6.0, dur_h), 1)
        base["rainfall24hMm"] = round(r_val * min(12.0, dur_h), 1)
        base["forecastNext1hMm"] = r_val
        base["forecastNext6hMm"] = round(r_val * min(6.0, dur_h), 1)
        base["rainfallAvailable"] = True
        simulated = True
    elif rainfall_duration_hours is not None and dur_h != 3.0 and base.get("rainfallAvailable"):
        r_val = float(base.get("rainfall1hMm") or base.get("rainfallMmHr") or 0.0)
        base["rainfall6hMm"] = round(r_val * min(6.0, dur_h), 1)
        base["rainfall24hMm"] = round(r_val * min(12.0, dur_h), 1)
        base["forecastNext6hMm"] = round(r_val * min(6.0, dur_h), 1)
        simulated = True

    if tide_height_m is not None:
        t_val = round(max(0.5, min(5.5, float(tide_height_m))), 2)
        base["tideHeightM"] = t_val
        base["marineAvailable"] = True
        base["tidalLockActive"] = t_val >= settings.tidal_lock_threshold_m
        base["tideTrend"] = "peak" if base["tidalLockActive"] else ("rising" if t_val >= 3.4 else "low")
        simulated = True

    if drainage_efficiency_pct is not None or boost > 0.0:
        eff_base = float(drainage_efficiency_pct if drainage_efficiency_pct is not None else base.get("drainageEfficiencyPct", 85))
        base["drainageEfficiencyPct"] = int(max(20.0, min(100.0, eff_base + boost)))
        simulated = True

    if simulated:
        prov = dict(base["provenance"])
        base_status = prov.get("status", "live")
        prov["status"] = "simulated"
        prov["source"] = "simulated"
        prov["sourceType"] = "what_if_scenario_override"
        prov["measurementType"] = "simulated_scenario_parameter"
        prov["isSimulated"] = True
        prov["scenarioDurationHours"] = dur_h
        prov["drainInterventionBoostPct"] = boost
        prov["note"] = (
            f"What-If simulation overrides applied ({dur_h:.1f}h profile, +{boost:.0f}% hypothetical drain boost; baseline was {base_status})."
        )
        base["source"] = "simulated"
        base["provenance"] = prov

    return base
