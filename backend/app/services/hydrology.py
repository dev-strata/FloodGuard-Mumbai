from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

import networkx as nx

MODEL_VERSION = "v2.1-heuristic"
FORECAST_HORIZON = "0-6h"
IST = timezone(timedelta(hours=5, minutes=30))

ALLOWED_STRUCTURE_CLASSES = {
    "bridge_deck",
    "bridge_approach",
    "tunnel",
    "underpass",
    "surface",
    "unclassified",
}


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def classify_risk_category(risk_score: float) -> tuple[str, str]:
    """
    Map numeric heuristic risk index (0-100) to:
      - riskCategory ('low' | 'moderate' | 'high' | 'severe')
      - severity UI color band ('safe' | 'caution' | 'deep' | 'critical')
    Note: UI severity bands represent heuristic risk levels, NOT calibrated depth in cm.
    """
    if risk_score >= 75.0:
        return "severe", "critical"
    if risk_score >= 50.0:
        return "high", "deep"
    if risk_score >= 25.0:
        return "moderate", "caution"
    return "low", "safe"


def classify_severity(depth_cm: float, tidal_lock_penalty: float = 0.0) -> str:
    """Categorize citizen-reported water depth (raw observation proxy only)."""
    if depth_cm > 40.0 or (tidal_lock_penalty >= 12.0 and depth_cm >= 34.0):
        return "critical"
    if depth_cm >= 20.0:
        return "deep"
    if depth_cm >= 10.0:
        return "caution"
    return "safe"


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _ensure_finite(name: str, value: float) -> float:
    val = float(value)
    if not math.isfinite(val):
        raise ValueError(f"Non-finite hydrology input for {name}")
    return val


def compute_segment_risk(
    *,
    elevation_m: float,
    ground_elevation_m: float | None = None,
    slope_pct: float = 1.0,
    hand_proxy_m: float | None = None,
    hand_m: float | None = None,
    dist_to_drainage_m: float = 1200.0,
    imperviousness_proxy_pct: float | None = None,
    impervious_pct: float | None = None,
    is_coastal_ward: bool = True,
    drainage_capacity_known: bool | None = None,
    drainage_data_known: bool | None = None,
    near_mapped_pumping_station: bool = False,
    basin_factor: float = 1.0,
    structure_class: str = "unclassified",
    is_elevated: bool = False,
    rainfall_1h_mm: float = 0.0,
    rainfall_6h_mm: float = 0.0,
    rainfall_24h_mm: float = 0.0,
    forecast_next_6h_mm: float = 0.0,
    tide_height_m: float = 3.0,
    drainage_efficiency_pct: float = 85.0,
    data_freshness: str = "live",
    is_weather_fallback: bool = False,
    citizen_reported_depth_cm: float | None = None,
    citizen_report_evidence_status: str | None = None,
) -> dict[str, Any]:
    """
    Transparent, versioned heuristic urban flood risk index (v2.1-heuristic, 0-100).
    Combines:
      1. Meteorological forcing (0 - 38.0 pts)
      2. Topography: HAND proxy + slope + basin factor (0 - 28.0 pts strictly bounded)
      3. Imperviousness ward proxy (0 - 12.0 pts)
      4. Drainage deficit & missing-data uncertainty (0 - 10.0 pts)
      5. Coastal/tidal context modifier (0 - 12.0 pts)
    Strict invariants:
      - Exact component ceiling sum = 100.0.
      - Strictly monotonically non-decreasing in rainfall inputs (zero -> tiny > 0 -> heavy)
        when all non-rain inputs are fixed.
      - Never outputs uncalibrated water depth (depth_cm) or recovery minutes.
      - Separates heuristic risk score from `dataQualityLevel` and observational verification.
    """
    elev = _ensure_finite("elevation_m", elevation_m)
    ground_elev = _ensure_finite("ground_elevation_m", ground_elevation_m if ground_elevation_m is not None else elev)
    slope_v = _ensure_finite("slope_pct", slope_pct)
    h_proxy = _ensure_finite(
        "hand_proxy_m",
        hand_proxy_m if hand_proxy_m is not None else (hand_m if hand_m is not None else 3.0),
    )
    dist_drain = _ensure_finite("dist_to_drainage_m", dist_to_drainage_m)
    imp_proxy = _ensure_finite(
        "imperviousness_proxy_pct",
        imperviousness_proxy_pct if imperviousness_proxy_pct is not None else (impervious_pct if impervious_pct is not None else 82.0),
    )
    basin_v = _ensure_finite("basin_factor", basin_factor)
    r1h = max(0.0, _ensure_finite("rainfall_1h_mm", rainfall_1h_mm))
    r6h = max(0.0, _ensure_finite("rainfall_6h_mm", rainfall_6h_mm))
    r24h = max(0.0, _ensure_finite("rainfall_24h_mm", rainfall_24h_mm))
    f6h = max(0.0, _ensure_finite("forecast_next_6h_mm", forecast_next_6h_mm))
    tide_v = _ensure_finite("tide_height_m", tide_height_m)
    eff_v = _clamp(_ensure_finite("drainage_efficiency_pct", drainage_efficiency_pct), 0.0, 100.0)

    # Resolve structure semantics cleanly without blind binary cap
    s_class = structure_class if structure_class in ALLOWED_STRUCTURE_CLASSES else "unclassified"
    if s_class == "unclassified" and is_elevated:
        s_class = "bridge_deck"

    drain_known = bool(
        drainage_capacity_known if drainage_capacity_known is not None else (drainage_data_known or False)
    )

    prediction_time = datetime.now(IST).isoformat()

    # Weighted multi-window meteorological forcing index (mm/hr-equivalent; cumulative multi-horizon index)
    effective_rain = (
        0.50 * r1h
        + 0.25 * (r6h / 3.0)
        + 0.15 * (r24h / 8.0)
        + 0.20 * (f6h / 3.0)
    )
    # Continuous monotonic gate from exact 0.0 at 0mm up to 1.0 at >= 12 weighted mm/hr
    rain_gate = _clamp((effective_rain / 12.0) ** 0.7, 0.0, 1.0) if effective_rain > 0.0 else 0.0

    # 1. Meteorological forcing (0.0 - 38.0 pts)
    rain_pts = min(38.0, effective_rain * 0.42)

    # 2. Topography: HAND proxy + slope + basin factor (strictly clamped 0.0 - 28.0 pts)
    hand_vuln = _clamp((8.0 - h_proxy) / 7.5, 0.05, 1.0)
    slope_vuln = _clamp((3.0 - slope_v) / 2.8, 0.10, 1.0)
    raw_terrain = min(28.0, (16.0 * hand_vuln + 8.0 * slope_vuln) * _clamp(basin_v, 0.85, 1.25))

    # 3. Urban imperviousness proxy (0.0 - 12.0 pts)
    imp_norm = _clamp((imp_proxy - 35.0) / 55.0, 0.10, 1.0)
    raw_impervious = 12.0 * imp_norm

    # 4. Drainage efficiency deficit (0.0 - 10.0 pts; missing drainage lowers dataQualityLevel & raises routing cost cleanly)
    eff_deficit = _clamp((100.0 - eff_v) / 65.0, 0.0, 1.0)
    raw_drainage = min(10.0, 10.0 * eff_deficit)

    # 5. Coastal/tidal context modifier (0.0 - 12.0 pts; never claimed as tide gauge truth)
    tidal_pts = 0.0
    if (
        s_class != "bridge_deck"
        and tide_v >= 4.0
        and (is_coastal_ward or dist_drain <= 1800.0)
        and h_proxy < 4.5
        and rain_gate > 0.0
    ):
        tide_excess = _clamp((tide_v - 3.9) / 1.1, 0.0, 1.0)
        tidal_pts = 12.0 * tide_excess * hand_vuln * rain_gate

    # Continuous dry-weather baseline susceptibility (added smoothly so 0 -> eps is strictly non-decreasing)
    if s_class == "bridge_deck":
        # Bridge/viaduct decks shed surface ponding, though extreme cloudburst visibility/runoff remains non-zero
        terrain_pts = 2.0 * rain_gate
        impervious_pts = 1.5 * rain_gate
        drainage_pts = 1.0 * rain_gate
        raw_total = rain_pts * 0.35 + terrain_pts + impervious_pts + drainage_pts
        risk_score = round(_clamp(raw_total, 0.0, 35.0), 1)
    else:
        dry_susceptibility = 4.0 * hand_vuln
        terrain_pts = raw_terrain * rain_gate
        impervious_pts = raw_impervious * rain_gate
        drainage_pts = raw_drainage * rain_gate
        base_sum = dry_susceptibility + rain_pts + terrain_pts + impervious_pts + drainage_pts + tidal_pts
        # Tunnels and low-HAND railway subways carry concentrated ponding structural vulnerability
        struct_mult = 1.15 if s_class in ("tunnel", "underpass") else (1.05 if s_class == "bridge_approach" else 1.0)
        risk_score = round(_clamp(base_sum * struct_mult, 0.0, 100.0), 1)

    # Missing inputs & honest data quality assessment (NOT calibrated statistical confidence)
    missing_inputs: list[str] = ["imperviousness_10m_lulc_raster", "true_dem_flow_accumulation_hand"]
    if not drain_known:
        missing_inputs.append("local_swd_drainage_capacity")
    if s_class == "unclassified":
        missing_inputs.append("verified_road_structure_classification")
    if is_weather_fallback or data_freshness in ("stale", "offline", "invalid_timestamp"):
        missing_inputs.append("fresh_weather_model_fetch")
    missing_inputs.append("official_imd_rain_gauge_and_colaba_tide_gauge")
    if citizen_report_evidence_status not in ("corroborated", "verified"):
        missing_inputs.append("verified_field_observation")

    if is_weather_fallback or data_freshness in ("stale", "offline", "invalid_timestamp"):
        data_quality_level = "low"
    elif not drain_known or s_class == "unclassified" or len(missing_inputs) >= 5:
        data_quality_level = "low" if len(missing_inputs) >= 5 else "medium"
    elif len(missing_inputs) >= 3:
        data_quality_level = "medium"
    else:
        data_quality_level = "high"

    risk_category, severity = classify_risk_category(risk_score)

    total_pts = max(1.0, rain_pts + terrain_pts + impervious_pts + drainage_pts + tidal_pts)
    factors = [
        {
            "label": "Rainfall & 6h Forecast (NWP Model)",
            "value": f"{r1h:.1f} mm/hr • 6h {r6h:.0f}mm • +6h {f6h:.0f}mm",
            "impactPct": int(round((rain_pts / total_pts) * 100)),
            "description": "Weighted Open-Meteo 1h/6h/24h/forecast rainfall forcing index (0–38 pts).",
        },
        {
            "label": "DEM Terrain, Structure & HAND Proxy",
            "value": f"HAND proxy {h_proxy:.1f}m • Slope {slope_v:.1f}% • {s_class.replace('_', ' ')}",
            "impactPct": int(round((terrain_pts / total_pts) * 100)),
            "description": (
                "Elevated bridge/viaduct deck sheds surface ponding."
                if s_class == "bridge_deck"
                else "Height Above Nearest Channel Polyline proxy & slope from Copernicus 90m samples (0–28 pts)."
            ),
        },
        {
            "label": "Imperviousness & Drainage Uncertainty",
            "value": (
                f"{imp_proxy:.0f}% proxy • "
                f"{'Near Sump (Capacity Unmapped)' if near_mapped_pumping_station and not drain_known else ('Capacity Known' if drain_known else 'Drainage Unmapped')}"
            ),
            "impactPct": int(round(((impervious_pts + drainage_pts) / total_pts) * 100)),
            "description": (
                "Ward-centroid impervious proxy + drainage capacity deficit (0–22 pts combined)."
                if drain_known
                else "Local SWD pipe capacity unknown (proximity to sump != known capacity); lowers dataQualityLevel and adds routing exposure margin."
            ),
        },
        {
            "label": "Coastal Tidal Model Context",
            "value": f"{tide_v:.2f}m (+{tidal_pts:.1f} pts)",
            "impactPct": int(round((tidal_pts / total_pts) * 100)),
            "description": (
                "Approximate sea-level outfall modifier on low-HAND coastal/creek basins (0–12 pts)."
                if tidal_pts > 0
                else "Below scenario tide threshold or non-coastal/bridge-deck corridor."
            ),
        },
    ]

    return {
        "risk_score": risk_score,
        "risk_category": risk_category,
        "data_quality_level": data_quality_level,
        # Deprecated alias preserved cleanly with explicit non-statistical semantics
        "confidence": data_quality_level,
        "missing_inputs": missing_inputs,
        "model_version": MODEL_VERSION,
        "prediction_time": prediction_time,
        "forecast_horizon": FORECAST_HORIZON,
        "data_freshness": data_freshness,
        "factors": factors,
        "elevation_m": round(elev, 2),
        "ground_elevation_m": round(ground_elev, 2),
        "hand_proxy_m": round(h_proxy, 2),
        "hand_m": round(h_proxy, 2),
        "slope_pct": round(slope_v, 2),
        "imperviousness_proxy_pct": round(imp_proxy, 1),
        "impervious_pct": round(imp_proxy, 1),
        "drainage_capacity_known": drain_known,
        "drainage_data_known": drain_known,
        "near_mapped_pumping_station": bool(near_mapped_pumping_station),
        "structure_class": s_class,
        "tidal_context_pts": round(tidal_pts, 1),
        "tidal_lock_penalty": round(tidal_pts, 1),
        "severity": severity,
        "citizen_reported_depth_cm": citizen_reported_depth_cm,
        "citizen_override_active": citizen_reported_depth_cm is not None,
    }


def evaluate_graph_hydrology(
    g: nx.DiGraph | nx.MultiDiGraph,
    telemetry: dict[str, Any],
    reports: list[dict[str, Any]],
    sensors: list[dict[str, Any]] | None = None,
) -> dict[Any, dict[str, Any]]:
    """
    Evaluate v2.1-heuristic risk scores, data quality levels, and strictly
    separated citizen observational evidence vs simulated sensor correlations.
    """
    from app.services.verification import resolve_corridor_evidence

    r1h = float(telemetry.get("rainfall1hMm", telemetry.get("rainfallMmHr", 0.0)))
    r6h = float(telemetry.get("rainfall6hMm", 0.0))
    r24h = float(telemetry.get("rainfall24hMm", 0.0))
    f6h = float(telemetry.get("forecastNext6hMm", 0.0))
    tide = float(telemetry["tideHeightM"])
    eff = float(telemetry["drainageEfficiencyPct"])
    prov = telemetry.get("provenance", {})
    freshness = str(prov.get("status", "live"))
    is_fallback = bool(prov.get("isFallback", False))
    active_sensors = sensors or []

    results: dict[Any, dict[str, Any]] = {}
    is_multi = isinstance(g, nx.MultiDiGraph)
    edge_iter = g.edges(keys=True, data=True) if is_multi else ((u, v, 0, d) for u, v, d in g.edges(data=True))

    for u, v, k, data in edge_iter:
        u_n, v_n = g.nodes[u], g.nodes[v]
        mid_lat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mid_lng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        ev = resolve_corridor_evidence(mid_lat, mid_lng, reports, active_sensors, radius_m=520.0)
        res = compute_segment_risk(
            elevation_m=float(data.get("elevation_m", 4.0)),
            ground_elevation_m=float(data.get("ground_elevation_m", data.get("elevation_m", 4.0))),
            slope_pct=float(data.get("slope_pct", 1.0)),
            hand_proxy_m=float(data.get("hand_proxy_m", data.get("hand_m", 2.5))),
            dist_to_drainage_m=float(data.get("dist_to_drainage_m", 1200.0)),
            imperviousness_proxy_pct=float(data.get("imperviousness_proxy_pct", data.get("impervious_pct", 82.0))),
            is_coastal_ward=bool(int(data.get("is_coastal_ward", 1))),
            drainage_capacity_known=bool(int(data.get("drainage_capacity_known", 0))),
            near_mapped_pumping_station=bool(int(data.get("near_mapped_pumping_station", data.get("drainage_data_known", 0)))),
            basin_factor=float(data.get("basin_factor", 1.0)),
            structure_class=str(data.get("structure_class", "bridge_deck" if int(data.get("is_elevated", 0)) == 1 else "surface")),
            is_elevated=bool(int(data.get("is_elevated", 0))),
            rainfall_1h_mm=r1h,
            rainfall_6h_mm=r6h,
            rainfall_24h_mm=r24h,
            forecast_next_6h_mm=f6h,
            tide_height_m=tide,
            drainage_efficiency_pct=eff,
            data_freshness=freshness,
            is_weather_fallback=is_fallback,
            citizen_reported_depth_cm=ev["citizen_reported_depth_cm"],
            citizen_report_evidence_status=ev["evidence_status"],
        )
        res["evidence_status"] = ev["evidence_status"]
        res["is_simulated_correlation"] = ev["is_simulated_correlation"]
        res["simulated_classification"] = ev["simulated_classification"]
        res["simulated_sensor_depth_cm"] = ev["simulated_sensor_depth_cm"]
        res["active_reports_count"] = ev["active_reports_count"]

        key = (u, v, k) if is_multi else (u, v)
        results[key] = res
    return results
