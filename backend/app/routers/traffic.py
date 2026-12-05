from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import APIRouter

from app.config import settings

logger = logging.getLogger("floodguard.traffic")

router = APIRouter(prefix="/api/traffic", tags=["traffic"])

MUMBAI_BBOX = "72.76,18.88,73.02,19.32"
TOMTOM_INCIDENTS_URL = "https://api.tomtom.com/traffic/services/5/incidentDetails"
_CACHE_TTL_SECONDS = 600.0
_REQUEST_TIMEOUT_SECONDS = 6.0

_cache_payload: dict[str, Any] | None = None
_cache_fetched_at: float = 0.0


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _fallback_payload(reason: str) -> dict[str, Any]:
    return {
        "status": "FALLBACK",
        "live": False,
        "provider": "TomTom Traffic Incidents v5",
        "bbox": MUMBAI_BBOX,
        "updatedAt": _iso_now(),
        "incidentCount": 0,
        "incidents": [],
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


def _normalize_tomtom_incidents(raw: dict[str, Any]) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    for item in raw.get("incidents", []) or []:
        props = item.get("properties") or {}
        geom = item.get("geometry") or {}
        coords = geom.get("coordinates")
        lat: float | None = None
        lng: float | None = None
        if isinstance(coords, list) and coords:
            first = coords[0] if isinstance(coords[0], list) else coords
            if isinstance(first, list) and len(first) >= 2:
                try:
                    lng = float(first[0])
                    lat = float(first[1])
                except (TypeError, ValueError):
                    lat, lng = None, None

        events = props.get("events") or []
        descriptions = [
            str(ev.get("description")).strip()
            for ev in events
            if isinstance(ev, dict) and ev.get("description")
        ]
        normalized.append(
            {
                "id": str(props.get("id") or f"tt-{len(normalized) + 1}"),
                "iconCategory": props.get("iconCategory"),
                "magnitudeOfDelay": props.get("magnitudeOfDelay"),
                "description": "; ".join(descriptions) if descriptions else "Traffic disruption",
                "from": props.get("from") or "",
                "to": props.get("to") or "",
                "delaySeconds": props.get("delay"),
                "lengthMeters": props.get("length"),
                "lat": lat,
                "lng": lng,
                "startTime": props.get("startTime"),
                "endTime": props.get("endTime"),
            }
        )
    return normalized


async def get_traffic_incidents_snapshot() -> dict[str, Any]:
    """Return Greater Mumbai traffic incidents with 10-minute TTL cache and safe fallback."""
    global _cache_payload, _cache_fetched_at

    now = time.monotonic()
    if _cache_payload is not None and (now - _cache_fetched_at) < _CACHE_TTL_SECONDS:
        return {**_cache_payload, "cached": True}

    api_key = settings.tomtom_api_key.strip()
    if not api_key:
        return _stale_or_fallback("TOMTOM_API_KEY not configured; serving deterministic Mumbai fallback.")

    params = {
        "bbox": MUMBAI_BBOX,
        "fields": "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code},startTime,endTime,from,to,length,delay}}}",
        "language": "en-GB",
        "timeValidityFilter": "present",
        "key": api_key,
    }

    try:
        async with httpx.AsyncClient(timeout=_REQUEST_TIMEOUT_SECONDS) as client:
            resp = await client.get(TOMTOM_INCIDENTS_URL, params=params)
        if resp.status_code != 200:
            logger.warning("TomTom upstream returned HTTP %s", resp.status_code)
            return _stale_or_fallback(f"TomTom upstream returned HTTP {resp.status_code}.")

        data = resp.json()
        all_incidents = _normalize_tomtom_incidents(data)
        sorted_incidents = sorted(
            all_incidents,
            key=lambda item: (
                int(item.get("magnitudeOfDelay") or 0),
                int(item.get("delaySeconds") or 0),
            ),
            reverse=True,
        )
        payload = {
            "status": "LIVE",
            "live": True,
            "cached": False,
            "provider": "TomTom Traffic Incidents v5",
            "bbox": MUMBAI_BBOX,
            "updatedAt": _iso_now(),
            "incidentCount": len(all_incidents),
            "incidents": sorted_incidents[:40],
        }
        _cache_payload = payload
        _cache_fetched_at = now
        return payload
    except Exception as exc:
        # Never log params or exception strings that might contain the API key
        logger.warning("TomTom traffic fetch failed (%s)", type(exc).__name__)
        return _stale_or_fallback(f"TomTom upstream unavailable ({type(exc).__name__}).")


@router.get("/incidents")
async def traffic_incidents() -> dict[str, Any]:
    return await get_traffic_incidents_snapshot()
