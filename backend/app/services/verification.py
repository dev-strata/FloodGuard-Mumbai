from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import networkx as nx

from app.services.hydrology import haversine_m

IST = timezone(timedelta(hours=5, minutes=30))

EVIDENCE_RANK: dict[str, int] = {
    "predicted_risk": 0,
    "reported": 1,
    "corroborated": 2,
    "verified": 3,
    "resolved": 0,
    "rejected": 0,
}


def _nearest_hand_m(g: nx.DiGraph | None, lat: float, lng: float) -> float:
    if g is None or g.number_of_nodes() == 0:
        return 2.5
    best_d = float("inf")
    best_hand = 3.0
    for _nid, nd in g.nodes(data=True):
        d = haversine_m(lat, lng, float(nd["y"]), float(nd["x"]))
        if d < best_d:
            best_d = d
            best_hand = float(nd.get("hand_m", 3.0))
    return best_hand


def evaluate_corroboration_for_reports(
    reports: list[dict[str, Any]],
    sensors: list[dict[str, Any]],
    g: nx.DiGraph | None = None,
    radius_m: float = 600.0,
    window_minutes: int = 90,
) -> list[tuple[str, str]]:
    """
    Evaluate independent evidence alignment for reports currently in 'reported' state.
    Upgrades to 'corroborated' ONLY when:
      1. 2+ distinct active citizen reports lie within 600m and 90 minutes, OR
      2. A citizen report aligns with a Simulated Sensor spike (thresholdExceeded=True)
         on a low-HAND corridor (HAND < 4.5m).
    Returns list of (report_id, corroboration_reason) that should be upgraded.
    """
    now = datetime.now(IST)
    upgrades: list[tuple[str, str]] = []

    active_reports = [
        r for r in reports if r.get("evidenceStatus", "reported") not in ("resolved", "rejected")
    ]

    def parse_ts(raw: str) -> datetime:
        try:
            dt = datetime.fromisoformat(raw)
            return dt if dt.tzinfo is not None else dt.replace(tzinfo=IST)
        except Exception:
            return now

    for rep in active_reports:
        if rep.get("evidenceStatus", "reported") != "reported":
            continue

        r_lat, r_lng = float(rep["lat"]), float(rep["lng"])
        r_time = parse_ts(str(rep.get("createdAt", "")))

        # Rule 1: Independent nearby citizen reports within 90 minutes
        nearby_peers = []
        for other in active_reports:
            if other["id"] == rep["id"]:
                continue
            o_time = parse_ts(str(other.get("createdAt", "")))
            if abs((r_time - o_time).total_seconds()) <= window_minutes * 60:
                if haversine_m(r_lat, r_lng, float(other["lat"]), float(other["lng"])) <= radius_m:
                    nearby_peers.append(other)

        if nearby_peers:
            upgrades.append(
                (
                    rep["id"],
                    f"Corroborated by {len(nearby_peers) + 1} independent nearby citizen reports within {window_minutes}m.",
                )
            )
            continue

        # Rule 2: Simulated sensor spike + low-HAND corridor terrain alignment
        hand_m = _nearest_hand_m(g, r_lat, r_lng)
        matching_sensors = [
            s
            for s in sensors
            if s.get("thresholdExceeded")
            and haversine_m(r_lat, r_lng, float(s["lat"]), float(s["lng"])) <= radius_m
        ]
        if matching_sensors and hand_m < 4.5:
            s0 = matching_sensors[0]
            upgrades.append(
                (
                    rep["id"],
                    f"Corroborated with Simulated Sensor ({s0['deviceId']}, {s0['depthCm']} cm) on low-HAND ({hand_m:.1f}m) corridor.",
                )
            )

    return upgrades


def resolve_corridor_evidence(
    lat: float,
    lng: float,
    reports: list[dict[str, Any]],
    sensors: list[dict[str, Any]],
    radius_m: float = 550.0,
) -> dict[str, Any]:
    """
    Separate forecast risk from active observational/simulated evidence near a corridor.
    Resolved and rejected reports are excluded from active hazard evidence.
    """
    best_status = "predicted_risk"
    best_rank = 0
    best_depth_cm: float | None = None
    active_report_count = 0
    sim_active = False

    for r in reports:
        status = str(r.get("evidenceStatus", "reported"))
        if status in ("resolved", "rejected"):
            continue
        if haversine_m(lat, lng, float(r["lat"]), float(r["lng"])) <= radius_m:
            active_report_count += 1
            rank = EVIDENCE_RANK.get(status, 1)
            if rank > best_rank:
                best_rank = rank
                best_status = status
            d = float(r.get("reportedDepthCm", 0.0))
            if best_depth_cm is None or d > best_depth_cm:
                best_depth_cm = d

    for s in sensors:
        if s.get("thresholdExceeded") and haversine_m(lat, lng, float(s["lat"]), float(s["lng"])) <= radius_m:
            sim_active = True
            d = float(s.get("depthCm", 0.0))
            if best_depth_cm is None or d > best_depth_cm:
                best_depth_cm = d

    return {
        "evidence_status": best_status,
        "is_simulated_evidence": sim_active,
        "active_reports_count": active_report_count,
        "observed_depth_cm": best_depth_cm,
    }
