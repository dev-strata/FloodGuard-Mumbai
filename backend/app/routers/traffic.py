from __future__ import annotations

import logging
import math
import os
import time
from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from fastapi import APIRouter, Query

router = APIRouter(prefix="/api/traffic", tags=["traffic"])
logger = logging.getLogger("floodguard.traffic")

TOMTOM_BBOX = "72.77,18.89,72.99,19.27"
TOMTOM_CACHE_TTL_SEC = 180

ICON_CATEGORY_MAP: dict[int, str] = {
    6: "Jam",
    7: "Lane Closed",
    8: "Road Closed",
    11: "Flooding",
}

MAGNITUDE_MAP: dict[int, str] = {
    1: "Minor",
    2: "Moderate",
    3: "Major",
    4: "Indefinite / Road Closure",
}

# Flood-sensitive Mumbai corridors/hotspots for ~500m spatial cross-check
MUMBAI_FLOOD_CORRIDORS: list[tuple[str, float, float]] = [
    ("Hindmata Junction", 19.0076, 72.8424),
    ("Sion Circle", 19.0434, 72.8634),
    ("King's Circle / Matunga", 19.0270, 72.8555),
    ("Andheri Subway", 19.1197, 72.8464),
    ("Milan Subway", 19.0928, 72.8432),
    ("Khar Subway", 19.0708, 72.8364),
    ("Malad Subway", 19.1869, 72.8484),
    ("Kurla / LBS Marg", 19.0726, 72.8794),
    ("Dadar TT", 19.0178, 72.8478),
    ("Chembur / Eastern Freeway", 19.0522, 72.9005),
    ("Bandra Kurla Complex", 19.0653, 72.8681),
    ("Parel / Lalbaug", 19.0012, 72.8415),
]

_traffic_cache: dict[str, Any] = {
    "fetched_at_epoch": 0.0,
    "fetched_at_iso": None,
    "raw_incidents": None,
}


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _nearest_corridor(coords: Any, geom_type: str) -> tuple[Optional[str], Optional[float]]:
    points: list[tuple[float, float]] = []
    if geom_type == "Point" and isinstance(coords, list) and len(coords) >= 2:
        points.append((float(coords[1]), float(coords[0])))
    elif geom_type == "LineString" and isinstance(coords, list):
        for pt in coords:
            if isinstance(pt, list) and len(pt) >= 2:
                points.append((float(pt[1]), float(pt[0])))
    if not points:
        return None, None

    best_name: Optional[str] = None
    best_dist = float("inf")
    for lat, lng in points:
        for cname, clat, clng in MUMBAI_FLOOD_CORRIDORS:
            d = _haversine_m(lat, lng, clat, clng)
            if d < best_dist:
                best_dist = d
                best_name = cname
    if best_dist <= 500.0:
        return best_name, round(best_dist, 1)
    return None, None


@router.get("/incidents")
async def get_traffic_incidents(
    rainfall_mm_hr: Optional[float] = Query(default=None, ge=0.0, le=500.0),
) -> dict[str, Any]:
    api_key = os.getenv("TOMTOM_API_KEY", "").strip()
    provenance = "TomTom Live Traffic - Indirect Disruption Signal, Not a Physical Water Gauge"
    active_rain = float(rainfall_mm_hr) if rainfall_mm_hr is not None else 0.0

    if not api_key:
        return {
            "status": "unavailable",
            "reason": "TOMTOM_API_KEY is not configured.",
            "provenance": provenance,
            "fetchedAt": None,
            "rainfallMmHr": active_rain,
            "incidents": [],
        }

    now = time.time()
    raw_incidents: Optional[list[dict[str, Any]]] = None
    fetched_at_iso = _traffic_cache.get("fetched_at_iso")
    response_status = "live"

    if (
        _traffic_cache.get("raw_incidents") is not None
        and (now - float(_traffic_cache.get("fetched_at_epoch", 0.0))) < TOMTOM_CACHE_TTL_SEC
    ):
        raw_incidents = _traffic_cache["raw_incidents"]
    else:
        url = (
            f"https://api.tomtom.com/traffic/services/5/incidentDetails"
            f"?key={api_key}"
            f"&bbox={TOMTOM_BBOX}"
            f"&fields={{incidents{{type,geometry{{type,coordinates}},properties{{iconCategory,magnitudeOfDelay,from,to,delay}}}}}}"
            f"&timeValidityFilter=present"
        )
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.get(url)
            if resp.status_code == 429:
                if _traffic_cache.get("raw_incidents") is not None:
                    raw_incidents = _traffic_cache["raw_incidents"]
                    response_status = "cached"
                else:
                    return {
                        "status": "unavailable",
                        "reason": "TomTom API rate limit reached.",
                        "provenance": provenance,
                        "fetchedAt": fetched_at_iso,
                        "rainfallMmHr": active_rain,
                        "incidents": [],
                    }
            else:
                resp.raise_for_status()
                payload = resp.json()
                raw_incidents = payload.get("incidents", [])
                fetched_at_iso = datetime.now(timezone.utc).isoformat()
                _traffic_cache["fetched_at_epoch"] = now
                _traffic_cache["fetched_at_iso"] = fetched_at_iso
                _traffic_cache["raw_incidents"] = raw_incidents
        except Exception as exc:
            logger.warning("TomTom traffic fetch failed: %s", repr(exc))
            if _traffic_cache.get("raw_incidents") is not None:
                raw_incidents = _traffic_cache["raw_incidents"]
                response_status = "cached"
            else:
                return {
                    "status": "unavailable",
                    "reason": f"TomTom API error: {repr(exc)}",
                    "provenance": provenance,
                    "fetchedAt": fetched_at_iso,
                    "rainfallMmHr": active_rain,
                    "incidents": [],
                }

    processed: list[dict[str, Any]] = []
    for idx, item in enumerate(raw_incidents or []):
        geom = item.get("geometry") or {}
        props = item.get("properties") or {}
        geom_type = str(geom.get("type") or "Point")
        coords = geom.get("coordinates") or []
        icon_cat = int(props.get("iconCategory") or 0)
        mag = int(props.get("magnitudeOfDelay") or 0)
        corridor_name, dist_m = _nearest_corridor(coords, geom_type)

        is_severe = icon_cat == 8 or mag >= 3 or icon_cat == 11
        if (active_rain >= 10.0 or icon_cat == 11) and is_severe and corridor_name is not None:
            tag = "traffic_corroborated_disruption"
        else:
            tag = "normal_traffic_disruption"

        processed.append(
            {
                "id": f"tt-{idx}",
                "geometryType": geom_type,
                "coordinates": coords,
                "iconCategory": icon_cat,
                "categoryLabel": ICON_CATEGORY_MAP.get(icon_cat, "Disruption"),
                "magnitudeOfDelay": mag,
                "magnitudeLabel": MAGNITUDE_MAP.get(mag, "Unknown"),
                "from": props.get("from") or "Unknown",
                "to": props.get("to") or "Unknown",
                "delaySeconds": props.get("delay"),
                "nearestCorridor": corridor_name,
                "distanceToCorridorM": dist_m,
                "crossCheckTag": tag,
            }
        )

    return {
        "status": response_status,
        "reason": None,
        "provenance": provenance,
        "fetchedAt": fetched_at_iso,
        "rainfallMmHr": active_rain,
        "incidents": processed,
    }
