from __future__ import annotations

import math
from typing import Any

import networkx as nx


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def classify_severity(depth_cm: float, tidal_lock_penalty: float = 0.0) -> str:
    if depth_cm > 40.0 or (tidal_lock_penalty >= 14.0 and depth_cm >= 34.0):
        return "critical"
    if depth_cm >= 20.0:
        return "deep"
    if depth_cm >= 10.0:
        return "caution"
    return "safe"


def compute_segment_hydrology(
    *,
    elevation_m: float,
    twi: float,
    basin_factor: float,
    is_elevated: bool,
    rainfall_mm_hr: float,
    tide_height_m: float,
    drainage_efficiency_pct: float,
    citizen_override_cm: float | None = None,
) -> dict[str, Any]:
    """
    Compute dynamic water depth (cm), Tidal-Lock penalty, severity, and Drainage Recovery ETA.
    """
    if is_elevated:
        # Elevated flyovers, sea links, and ROBs shed runoff rapidly; never flood-locked
        splash_cm = round(min(4.5, rainfall_mm_hr * 0.025), 1)
        if citizen_override_cm is not None and citizen_override_cm > splash_cm:
            splash_cm = round(min(25.0, citizen_override_cm * 0.4), 1)
        return {
            "depth_cm": splash_cm,
            "tidal_lock_penalty": 0.0,
            "severity": classify_severity(splash_cm, 0.0),
            "drainage_recovery_mins": 0 if splash_cm < 5 else 6,
            "citizen_override_active": citizen_override_cm is not None,
            "twi_contribution_cm": splash_cm,
            "rainfall_contribution_cm": splash_cm,
        }

    twi_norm = max(0.15, min(1.30, (twi - 4.0) / 8.5))
    elev_vuln = max(0.08, min(1.40, (7.0 - elevation_m) / 5.2))
    drain_factor = 100.0 / max(25.0, drainage_efficiency_pct)

    rainfall_cm = (rainfall_mm_hr * 0.34) * twi_norm * elev_vuln * basin_factor * drain_factor

    tidal_penalty = 0.0
    if tide_height_m >= 4.2 and elevation_m < 4.8:
        tide_excess = tide_height_m - 4.0
        rain_amp = 0.65 + 0.35 * min(1.5, rainfall_mm_hr / 60.0)
        tidal_penalty = tide_excess * 18.5 * elev_vuln * rain_amp
    elif tide_height_m >= 3.6 and elevation_m < 3.0:
        tidal_penalty = (tide_height_m - 3.6) * 7.5 * elev_vuln

    computed_depth = round(max(0.0, min(145.0, rainfall_cm + tidal_penalty)), 1)
    citizen_active = False

    if citizen_override_cm is not None and citizen_override_cm > computed_depth:
        # Blend/override with verified ground truth report
        computed_depth = round(0.3 * computed_depth + 0.7 * citizen_override_cm, 1)
        citizen_active = True

    severity = classify_severity(computed_depth, tidal_penalty)

    # Drainage recovery ETA (minutes to fall below 10cm safe threshold)
    if computed_depth <= 8.0:
        recovery_mins = 0
    else:
        excess_cm = computed_depth - 8.0
        tidal_locked = tide_height_m >= 4.2 and elevation_m < 4.5
        base_rate_cm_per_min = 0.34 if tidal_locked else 0.92
        effective_rate = base_rate_cm_per_min * (max(25.0, drainage_efficiency_pct) / 100.0)
        recovery_mins = int(round(min(360, excess_cm / max(0.15, effective_rate))))

    return {
        "depth_cm": computed_depth,
        "tidal_lock_penalty": round(tidal_penalty, 1),
        "severity": severity,
        "drainage_recovery_mins": recovery_mins,
        "citizen_override_active": citizen_active,
        "twi_contribution_cm": round(rainfall_cm * 0.45, 1),
        "rainfall_contribution_cm": round(rainfall_cm * 0.55, 1),
    }


def match_citizen_override(
    lat: float,
    lng: float,
    reports: list[dict[str, Any]],
    radius_m: float = 550.0,
) -> float | None:
    best: float | None = None
    for r in reports:
        d = haversine_m(lat, lng, float(r["lat"]), float(r["lng"]))
        if d <= radius_m:
            depth = float(r.get("reportedDepthCm", 0.0))
            if best is None or depth > best:
                best = depth
    return best


def evaluate_graph_hydrology(
    g: nx.DiGraph,
    telemetry: dict[str, Any],
    reports: list[dict[str, Any]],
) -> dict[tuple[str, str], dict[str, Any]]:
    """Evaluate real-time depth, severity, and recovery ETA for every edge in the Mumbai road graph."""
    rain = float(telemetry["rainfallMmHr"])
    tide = float(telemetry["tideHeightM"])
    eff = float(telemetry["drainageEfficiencyPct"])

    results: dict[tuple[str, str], dict[str, Any]] = {}
    for u, v, data in g.edges(data=True):
        u_n, v_n = g.nodes[u], g.nodes[v]
        mid_lat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mid_lng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        override_cm = match_citizen_override(mid_lat, mid_lng, reports, radius_m=520.0)
        hydro = compute_segment_hydrology(
            elevation_m=float(data.get("elevation_m", 4.0)),
            twi=float(data.get("twi", 7.0)),
            basin_factor=float(data.get("basin_factor", 1.0)),
            is_elevated=bool(int(data.get("is_elevated", 0))),
            rainfall_mm_hr=rain,
            tide_height_m=tide,
            drainage_efficiency_pct=eff,
            citizen_override_cm=override_cm,
        )
        results[(u, v)] = hydro
    return results
