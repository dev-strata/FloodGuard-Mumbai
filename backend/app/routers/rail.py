from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import APIRouter

from app.config import settings

logger = logging.getLogger("floodguard.rail")

router = APIRouter(prefix="/api/rail", tags=["rail"])

RAILCORE_STATUS_URL = "https://api.railcore.in/v1/mumbai/suburban/status"
_CACHE_TTL_SECONDS = 900.0
_NEGATIVE_CACHE_TTL_SECONDS = 300.0
_REQUEST_TIMEOUT_SECONDS = 2.5

_cache_payload: dict[str, Any] | None = None
_cache_fetched_at: float = 0.0
_negative_cache_payload: dict[str, Any] | None = None
_negative_cache_at: float = 0.0

BASELINE_CORRIDORS: list[dict[str, Any]] = [
    {
        "id": "western",
        "name": "Western Line",
        "stations": ["Dadar", "Andheri", "Borivali"],
        "status": "normal",
        "delayMinutes": 0,
        "note": "Baseline schedule (no live RailCore feed connected).",
    },
    {
        "id": "central",
        "name": "Central Line",
        "stations": ["CSMT", "Dadar", "Kurla", "Sion", "Thane"],
        "status": "normal",
        "delayMinutes": 0,
        "note": "Baseline schedule (no live RailCore feed connected).",
    },
    {
        "id": "harbour",
        "name": "Harbour Line",
        "stations": ["Wadala", "Kurla", "Mankhurd"],
        "status": "normal",
        "delayMinutes": 0,
        "note": "Baseline schedule (no live RailCore feed connected).",
    },
]


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _fallback_payload(reason: str) -> dict[str, Any]:
    return {
        "status": "FALLBACK",
        "live": False,
        "provider": "RailCore Mumbai Suburban",
        "updatedAt": _iso_now(),
        "corridors": [dict(c) for c in BASELINE_CORRIDORS],
        "note": reason,
    }


def _stale_or_fallback(reason: str) -> dict[str, Any]:
    if _cache_payload is not None:
        return {
            **_cache_payload,
            "status": "STALE_CACHE",
            "live": False,
            "note": reason,
        }
    return _fallback_payload(reason)


def _normalize_corridors(raw: dict[str, Any]) -> list[dict[str, Any]]:
    incoming = raw.get("corridors")
    if not isinstance(incoming, list) or not incoming:
        return [dict(c) for c in BASELINE_CORRIDORS]

    by_id: dict[str, dict[str, Any]] = {}
    for item in incoming:
        if isinstance(item, dict) and item.get("id"):
            by_id[str(item["id"]).lower()] = item

    merged: list[dict[str, Any]] = []
    for base in BASELINE_CORRIDORS:
        match = by_id.get(base["id"])
        if match:
            merged.append(
                {
                    "id": base["id"],
                    "name": str(match.get("name") or base["name"]),
                    "stations": match.get("stations") or base["stations"],
                    "status": str(match.get("status") or "normal"),
                    "delayMinutes": int(match.get("delayMinutes") or 0),
                    "note": str(match.get("note") or ""),
                }
            )
        else:
            merged.append(dict(base))
    return merged


async def get_rail_status_snapshot() -> dict[str, Any]:
    """Return Mumbai suburban rail corridor status with 15-minute TTL cache and 5-minute negative cache."""
    global _cache_payload, _cache_fetched_at, _negative_cache_payload, _negative_cache_at

    now = time.monotonic()
    if _cache_payload is not None and (now - _cache_fetched_at) < _CACHE_TTL_SECONDS:
        return {**_cache_payload, "cached": True}

    if _negative_cache_payload is not None and (now - _negative_cache_at) < _NEGATIVE_CACHE_TTL_SECONDS:
        return {**_negative_cache_payload, "cached": True}

    api_key = settings.railcore_api_key.strip()
    if not api_key:
        snap = _stale_or_fallback("RAILCORE_API_KEY not configured; serving deterministic Mumbai baseline.")
        _negative_cache_payload = snap
        _negative_cache_at = now
        return snap

    try:
        async with httpx.AsyncClient(timeout=_REQUEST_TIMEOUT_SECONDS) as client:
            resp = await client.get(
                RAILCORE_STATUS_URL,
                headers={"Authorization": f"Bearer {api_key}", "Accept": "application/json"},
            )
        if resp.status_code != 200:
            logger.warning("RailCore upstream returned HTTP %s", resp.status_code)
            snap = _stale_or_fallback(f"RailCore upstream returned HTTP {resp.status_code}.")
            _negative_cache_payload = snap
            _negative_cache_at = now
            return snap

        data = resp.json()
        corridors = _normalize_corridors(data if isinstance(data, dict) else {})
        payload = {
            "status": "LIVE",
            "live": True,
            "cached": False,
            "provider": "RailCore Mumbai Suburban",
            "updatedAt": _iso_now(),
            "corridors": corridors,
        }
        _cache_payload = payload
        _cache_fetched_at = now
        _negative_cache_payload = None
        return payload
    except Exception as exc:
        # Never log headers or exception messages that might contain credentials
        logger.warning("RailCore status fetch failed (%s)", type(exc).__name__)
        snap = _stale_or_fallback(f"RailCore upstream unavailable ({type(exc).__name__}).")
        _negative_cache_payload = snap
        _negative_cache_at = now
        return snap


@router.get("/status")
async def rail_status() -> dict[str, Any]:
    return await get_rail_status_snapshot()
