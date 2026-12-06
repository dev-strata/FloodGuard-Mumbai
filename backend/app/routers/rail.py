from __future__ import annotations

import asyncio
import logging
import math
import time
from collections import deque
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import APIRouter

from app.config import settings

logger = logging.getLogger("floodguard.rail")

router = APIRouter(prefix="/api/rail", tags=["rail"])

RAILCORE_LIVE_BOARD_URL = "https://ir.railcore.tech/v1/stations/{station_code}/live?window_hours=4"
_CACHE_TTL_SECONDS = 1800.0  # 30-minute live TTL cache (quota-safe for RailCore Free tier)
_NEGATIVE_CACHE_TTL_SECONDS = 300.0
_REQUEST_TIMEOUT_SECONDS = 4.0

_cache_payload: dict[str, Any] | None = None
_cache_fetched_at: float = 0.0
_negative_cache_payload: dict[str, Any] | None = None
_negative_cache_at: float = 0.0

# Mumbai Suburban Rail Topology
STATIONS: dict[str, dict[str, Any]] = {
    # Western Line
    "CCG": {"code": "CCG", "name": "Churchgate", "lat": 18.9355, "lng": 72.8273, "lines": ["western"]},
    "MMCT": {"code": "MMCT", "name": "Mumbai Central", "lat": 18.9690, "lng": 72.8193, "lines": ["western"]},
    "DR": {"code": "DR", "name": "Dadar", "lat": 19.0178, "lng": 72.8432, "lines": ["western", "central"]},
    "BA": {"code": "BA", "name": "Bandra", "lat": 19.0544, "lng": 72.8402, "lines": ["western"]},
    "ADH": {"code": "ADH", "name": "Andheri", "lat": 19.1197, "lng": 72.8464, "lines": ["western"]},
    "BVI": {"code": "BVI", "name": "Borivali", "lat": 19.2288, "lng": 72.8568, "lines": ["western"]},
    # Central Line
    "CSMT": {"code": "CSMT", "name": "CSMT", "lat": 18.9402, "lng": 72.8355, "lines": ["central", "harbour"]},
    "BY": {"code": "BY", "name": "Byculla", "lat": 18.9765, "lng": 72.8330, "lines": ["central"]},
    "SIN": {"code": "SIN", "name": "Sion", "lat": 19.0462, "lng": 72.8634, "lines": ["central"]},
    "CLA": {"code": "CLA", "name": "Kurla", "lat": 19.0658, "lng": 72.8794, "lines": ["central", "harbour"]},
    "GC": {"code": "GC", "name": "Ghatkopar", "lat": 19.0856, "lng": 72.9082, "lines": ["central"]},
    "TNA": {"code": "TNA", "name": "Thane", "lat": 19.1860, "lng": 72.9759, "lines": ["central"]},
    # Harbour Line
    "VDLR": {"code": "VDLR", "name": "Wadala Road", "lat": 19.0163, "lng": 72.8588, "lines": ["harbour"]},
    "CMBR": {"code": "CMBR", "name": "Chembur", "lat": 19.0622, "lng": 72.9006, "lines": ["harbour"]},
    "MNKD": {"code": "MNKD", "name": "Mankhurd", "lat": 19.0485, "lng": 72.9325, "lines": ["harbour"]},
    "VSH": {"code": "VSH", "name": "Vashi", "lat": 19.0633, "lng": 72.9988, "lines": ["harbour"]},
}

LINE_SEQUENCES: dict[str, list[str]] = {
    "western": ["CCG", "MMCT", "DR", "BA", "ADH", "BVI"],
    "central": ["CSMT", "BY", "DR", "SIN", "CLA", "GC", "TNA"],
    "harbour": ["CSMT", "VDLR", "CLA", "CMBR", "MNKD", "VSH"],
}

INTERCHANGE_CODES = {"DR", "CLA", "CSMT"}
FLOOD_PRONE_STATIONS = {"SIN", "CLA", "DR", "VDLR", "BA"}

BASELINE_CORRIDORS: list[dict[str, Any]] = [
    {
        "id": "western",
        "name": "Western Line",
        "stations": ["Dadar", "Andheri", "Borivali"],
        "status": "normal",
        "delayMinutes": 0,
        "maxDelayMinutes": 0,
        "sampleTrains": [],
        "note": "Baseline schedule (no live RailCore feed connected).",
    },
    {
        "id": "central",
        "name": "Central Line",
        "stations": ["CSMT", "Dadar", "Kurla", "Sion", "Thane"],
        "status": "normal",
        "delayMinutes": 0,
        "maxDelayMinutes": 0,
        "sampleTrains": [],
        "note": "Baseline schedule (no live RailCore feed connected).",
    },
    {
        "id": "harbour",
        "name": "Harbour Line",
        "stations": ["Wadala", "Kurla", "Mankhurd"],
        "status": "normal",
        "delayMinutes": 0,
        "maxDelayMinutes": 0,
        "sampleTrains": [],
        "note": "Baseline schedule (no live RailCore feed connected).",
    },
]


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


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


def _parse_train_entry(raw: dict[str, Any]) -> dict[str, Any]:
    delay_raw = raw.get("delayMinutes", raw.get("delay_minutes", raw.get("delay", 0)))
    try:
        delay_min = max(0, int(delay_raw or 0))
    except (TypeError, ValueError):
        delay_min = 0
    return {
        "trainNumber": str(raw.get("trainNumber") or raw.get("train_number") or raw.get("number") or "LOCAL"),
        "trainName": str(raw.get("trainName") or raw.get("train_name") or raw.get("name") or "Mumbai Suburban"),
        "delayMinutes": delay_min,
        "platform": str(raw.get("platform") or raw.get("pf") or "—"),
        "status": str(raw.get("status") or ("Delayed" if delay_min > 0 else "On Time")),
    }


async def _fetch_hub_board(client: httpx.AsyncClient, station_code: str, api_key: str) -> tuple[str, list[dict[str, Any]], int]:
    url = RAILCORE_LIVE_BOARD_URL.format(station_code=station_code)
    resp = await client.get(url, headers={"X-RailCore-Key": api_key, "Accept": "application/json"})
    if resp.status_code != 200:
        return station_code, [], resp.status_code
    body = resp.json()
    trains_raw = ((body.get("data") if isinstance(body, dict) else None) or {}).get("trains") or []
    trains = [_parse_train_entry(t) for t in trains_raw if isinstance(t, dict)]
    return station_code, trains, 200


def _build_corridor_summary(
    corridor_id: str,
    name: str,
    stations: list[str],
    trains: list[dict[str, Any]],
) -> dict[str, Any]:
    if not trains:
        return {
            "id": corridor_id,
            "name": name,
            "stations": stations,
            "status": "normal",
            "delayMinutes": 0,
            "maxDelayMinutes": 0,
            "sampleTrains": [],
            "note": "No delays reported on hub board.",
        }
    delays = [t["delayMinutes"] for t in trains]
    avg_delay = round(sum(delays) / len(delays))
    max_delay = max(delays)
    status_str = "disrupted" if max_delay >= 25 else ("delayed" if avg_delay >= 5 else "normal")
    return {
        "id": corridor_id,
        "name": name,
        "stations": stations,
        "status": status_str,
        "delayMinutes": avg_delay,
        "maxDelayMinutes": max_delay,
        "sampleTrains": trains[:3],
        "note": f"Live RailCore board ({len(trains)} trains sampled).",
    }


async def get_rail_status_snapshot() -> dict[str, Any]:
    """Return Mumbai suburban rail corridor status with 30-minute live TTL cache and 5-minute negative cache."""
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
            results = await asyncio.gather(
                _fetch_hub_board(client, "BVI", api_key),
                _fetch_hub_board(client, "DR", api_key),
                _fetch_hub_board(client, "CSMT", api_key),
                return_exceptions=True,
            )

        boards: dict[str, list[dict[str, Any]]] = {}
        http_errors: list[int] = []
        for res in results:
            if isinstance(res, Exception):
                continue
            code, trains, status_code = res
            if status_code == 200:
                boards[code] = trains
            else:
                http_errors.append(status_code)

        if not boards:
            err_note = f"RailCore upstream returned HTTP {http_errors[0]}." if http_errors else "RailCore upstream unavailable."
            logger.warning("RailCore boards unavailable (%s)", err_note)
            snap = _stale_or_fallback(err_note)
            _negative_cache_payload = snap
            _negative_cache_at = now
            return snap

        western_trains = boards.get("BVI", []) + boards.get("DR", [])[:3]
        central_trains = boards.get("DR", []) + boards.get("CSMT", [])[:3]
        harbour_trains = boards.get("CSMT", [])

        corridors = [
            _build_corridor_summary("western", "Western Line", ["Dadar", "Andheri", "Borivali"], western_trains),
            _build_corridor_summary("central", "Central Line", ["CSMT", "Dadar", "Kurla", "Sion", "Thane"], central_trains),
            _build_corridor_summary("harbour", "Harbour Line", ["Wadala", "Kurla", "Mankhurd"], harbour_trains),
        ]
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
        logger.warning("RailCore status fetch failed (%s)", type(exc).__name__)
        snap = _stale_or_fallback(f"RailCore upstream unavailable ({type(exc).__name__}).")
        _negative_cache_payload = snap
        _negative_cache_at = now
        return snap


def _shortest_station_path(start_code: str, end_code: str) -> tuple[list[str], list[str], str | None]:
    """BFS across Mumbai's 3 suburban lines returning (station_codes, lines_used, interchange_name)."""
    if start_code == end_code:
        lines = STATIONS[start_code]["lines"]
        return [start_code], [lines[0]], None

    adj: dict[str, list[tuple[str, str]]] = {code: [] for code in STATIONS}
    for line_id, seq in LINE_SEQUENCES.items():
        for i in range(len(seq) - 1):
            a, b = seq[i], seq[i + 1]
            adj[a].append((b, line_id))
            adj[b].append((a, line_id))

    queue: deque[tuple[str, list[str], list[str]]] = deque([(start_code, [start_code], [])])
    visited: set[str] = {start_code}
    while queue:
        curr, path, lines = queue.popleft()
        if curr == end_code:
            ordered_lines: list[str] = []
            for ln in lines:
                if not ordered_lines or ordered_lines[-1] != ln:
                    ordered_lines.append(ln)
            interchange: str | None = None
            if len(ordered_lines) > 1:
                for idx in range(1, len(path) - 1):
                    if path[idx] in INTERCHANGE_CODES:
                        interchange = STATIONS[path[idx]]["name"]
                        break
            return path, ordered_lines, interchange

        for nxt, line_id in adj[curr]:
            if nxt not in visited:
                visited.add(nxt)
                queue.append((nxt, [*path, nxt], [*lines, line_id]))

    return [start_code, end_code], [STATIONS[start_code]["lines"][0]], None


def compute_suburban_rail_route(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    hotspots: list[dict[str, Any]],
    rail_snapshot: dict[str, Any],
) -> dict[str, Any]:
    """Compute nearest dry stations, shortest suburban rail path, live RailCore delays, and track flood alerts."""
    def _nearest_station(lat: float, lng: float) -> tuple[str, float]:
        best_code = "DR"
        best_km = float("inf")
        for code, st in STATIONS.items():
            d = _haversine_km(lat, lng, float(st["lat"]), float(st["lng"]))
            if d < best_km:
                best_km = d
                best_code = code
        return best_code, best_km

    start_code, first_mile_km = _nearest_station(origin_lat, origin_lng)
    end_code, last_mile_km = _nearest_station(dest_lat, dest_lng)
    path_codes, lines_used, interchange = _shortest_station_path(start_code, end_code)

    corridor_by_id = {c["id"]: c for c in (rail_snapshot.get("corridors") or []) if isinstance(c, dict)}
    delay_minutes = sum(int((corridor_by_id.get(ln) or {}).get("delayMinutes") or 0) for ln in lines_used)
    sample_trains: list[dict[str, Any]] = []
    for ln in lines_used:
        sample_trains.extend((corridor_by_id.get(ln) or {}).get("sampleTrains") or [])

    track_flood_warnings: list[str] = []
    for code in path_codes:
        if code not in FLOOD_PRONE_STATIONS:
            continue
        st = STATIONS[code]
        for h in hotspots:
            if _haversine_km(float(st["lat"]), float(st["lng"]), float(h["lat"]), float(h["lng"])) <= 1.2:
                if float(h.get("riskScore", 0)) >= 55:
                    track_flood_warnings.append(
                        f"{st['name']} track watch (nearby {h['name']} score {round(float(h['riskScore']))}/100)"
                    )
                    break

    first_mile_min = max(4, round(first_mile_km * 4.5))
    last_mile_min = max(4, round(last_mile_km * 4.5))
    rail_hops = max(1, len(path_codes) - 1)
    rail_ride_min = rail_hops * 7 + (5 if interchange else 0) + delay_minutes
    total_eta_min = first_mile_min + rail_ride_min + last_mile_min

    safety_score = max(
        20,
        min(98, 92 - len(track_flood_warnings) * 12 - min(18, delay_minutes // 2)),
    )

    return {
        "lines": [ln.capitalize() for ln in lines_used],
        "stations": [STATIONS[c]["name"] for c in path_codes],
        "interchange": interchange,
        "delayMinutes": delay_minutes,
        "sampleTrains": sample_trains[:3],
        "trackFloodWarnings": track_flood_warnings,
        "firstMileKm": round(first_mile_km, 2),
        "lastMileKm": round(last_mile_km, 2),
        "totalEtaMin": total_eta_min,
        "safetyScore": safety_score,
        "railLive": bool(rail_snapshot.get("live", False)),
    }


@router.get("/status")
async def rail_status() -> dict[str, Any]:
    return await get_rail_status_snapshot()
