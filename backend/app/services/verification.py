from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

import networkx as nx

IST = timezone(timedelta(hours=5, minutes=30))

EVIDENCE_RANK: dict[str, int] = {
    "predicted_risk": 0,
    "reported": 1,
    "corroborated": 2,
    "verified": 3,
    "rejected": 0,
}


def _geodesic_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _nearest_hand_proxy_m(g: nx.DiGraph | None, lat: float, lng: float) -> float:
    if g is None or g.number_of_nodes() == 0:
        return 2.5
    best_d = float("inf")
    best_hand = 3.0
    for _nid, nd in g.nodes(data=True):
        d = _geodesic_m(lat, lng, float(nd["y"]), float(nd["x"]))
        if d < best_d:
            best_d = d
            best_hand = float(nd.get("hand_proxy_m", nd.get("hand_m", 3.0)))
    return best_hand


def _parse_ts(raw: str, fallback: datetime) -> datetime:
    try:
        dt = datetime.fromisoformat(raw)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=IST)
    except Exception:
        return fallback


def evaluate_corroboration_for_reports(
    reports: list[dict[str, Any]],
    sensors: list[dict[str, Any]] | None = None,
    g: nx.DiGraph | None = None,
    radius_m: float = 600.0,
    window_minutes: int = 90,
) -> list[tuple[str, str]]:
    """
    Evaluate multi-report spatial/temporal corroboration ONLY across real active
    citizen submissions (never using simulated sensors, upvotes, rejected, or resolved items).

    Qualifies for `corroborated` only when 2+ active submissions with distinct IDs
    and distinct clientReportIds lie within `radius_m` (600m) and `window_minutes` (90m).
    Note: multi-report corroboration reflects proximity of separate submissions, NOT
    cryptographic proof of distinct human identities.
    """
    _ = (sensors, g)  # Simulated sensors are strictly excluded from real report corroboration
    now = datetime.now(IST)
    upgrades: list[tuple[str, str]] = []

    eligible: list[dict[str, Any]] = []
    for r in reports:
        ev_status = str(r.get("evidenceStatus", "reported"))
        op_status = str(r.get("operationalStatus", "active"))
        if ev_status == "rejected" or op_status == "resolved":
            continue
        try:
            if "expiresAt" in r and r["expiresAt"]:
                if _parse_ts(str(r["expiresAt"]), now) <= now:
                    continue
        except Exception:
            pass
        eligible.append(r)

    for rep in eligible:
        if str(rep.get("evidenceStatus", "reported")) != "reported":
            continue

        r_lat, r_lng = float(rep["lat"]), float(rep["lng"])
        r_time = _parse_ts(str(rep.get("createdAt", "")), now)
        r_cid = str(rep.get("clientReportId") or "").strip()

        nearby_peers: list[dict[str, Any]] = []
        seen_cids: set[str] = {r_cid} if r_cid else set()
        for other in eligible:
            if other["id"] == rep["id"]:
                continue
            o_cid = str(other.get("clientReportId") or "").strip()
            if o_cid and o_cid in seen_cids:
                continue
            o_time = _parse_ts(str(other.get("createdAt", "")), now)
            if abs((r_time - o_time).total_seconds()) <= window_minutes * 60:
                if _geodesic_m(r_lat, r_lng, float(other["lat"]), float(other["lng"])) <= radius_m:
                    nearby_peers.append(other)
                    if o_cid:
                        seen_cids.add(o_cid)

        if nearby_peers:
            upgrades.append(
                (
                    rep["id"],
                    (
                        f"Multi-report corroboration: {len(nearby_peers) + 1} separate submissions "
                        f"within {int(radius_m)}m & {window_minutes}m (anonymous; independence unverified)."
                    ),
                )
            )

    return upgrades


def evaluate_simulated_sensor_correlations(
    reports: list[dict[str, Any]],
    sensors: list[dict[str, Any]],
    g: nx.DiGraph | None = None,
    radius_m: float = 600.0,
) -> list[dict[str, Any]]:
    """
    Compute ephemeral `SIMULATED_SCENARIO_CORRELATION` overlays between virtual
    simulated sensors and active reports without mutating any citizen report status.
    Deleting/expiring the simulated sensor immediately eliminates the correlation.
    """
    correlations: list[dict[str, Any]] = []
    for rep in reports:
        if rep.get("evidenceStatus") == "rejected" or rep.get("operationalStatus") == "resolved":
            continue
        r_lat, r_lng = float(rep["lat"]), float(rep["lng"])
        hand_m = _nearest_hand_proxy_m(g, r_lat, r_lng)
        for s in sensors:
            if not s.get("isSimulated", True) or not s.get("thresholdExceeded"):
                continue
            dist = _geodesic_m(r_lat, r_lng, float(s["lat"]), float(s["lng"]))
            if dist <= radius_m:
                correlations.append(
                    {
                        "classification": "SIMULATED_SCENARIO_CORRELATION",
                        "isSimulated": True,
                        "reportId": rep["id"],
                        "sensorId": s["id"],
                        "deviceId": s["deviceId"],
                        "distanceM": round(dist, 1),
                        "handProxyM": round(hand_m, 2),
                        "note": (
                            f"Simulated sensor {s['deviceId']} ({s['depthCm']} cm) overlaps "
                            f"report {rep['id']} within {round(dist)}m (simulation-only; real report unchanged)."
                        ),
                    }
                )
    return correlations


def resolve_corridor_evidence(
    lat: float,
    lng: float,
    reports: list[dict[str, Any]],
    sensors: list[dict[str, Any]],
    radius_m: float = 550.0,
) -> dict[str, Any]:
    """
    Separate forecast risk from active observational citizen reports AND keep
    simulated virtual sensors strictly isolated as `SIMULATED_SCENARIO_CORRELATION`.
    """
    best_status = "predicted_risk"
    best_rank = 0
    best_report_depth_cm: float | None = None
    active_report_count = 0
    sim_active = False
    sim_depth_cm: float | None = None

    for r in reports:
        ev_status = str(r.get("evidenceStatus", "reported"))
        op_status = str(r.get("operationalStatus", "active"))
        if ev_status == "rejected" or op_status == "resolved":
            continue
        if _geodesic_m(lat, lng, float(r["lat"]), float(r["lng"])) <= radius_m:
            active_report_count += 1
            rank = EVIDENCE_RANK.get(ev_status, 1)
            if rank > best_rank:
                best_rank = rank
                best_status = ev_status
            if not r.get("depthUnknown") and r.get("reportedDepthCm") is not None:
                d = float(r["reportedDepthCm"])
                if best_report_depth_cm is None or d > best_report_depth_cm:
                    best_report_depth_cm = d

    for s in sensors:
        if s.get("thresholdExceeded") and _geodesic_m(lat, lng, float(s["lat"]), float(s["lng"])) <= radius_m:
            sim_active = True
            d = float(s.get("depthCm", 0.0))
            if sim_depth_cm is None or d > sim_depth_cm:
                sim_depth_cm = d

    return {
        "evidence_status": best_status,
        "is_simulated_correlation": sim_active,
        "simulated_classification": "SIMULATED_SCENARIO_CORRELATION" if sim_active else None,
        "active_reports_count": active_report_count,
        "citizen_reported_depth_cm": best_report_depth_cm,
        "simulated_sensor_depth_cm": sim_depth_cm,
    }
