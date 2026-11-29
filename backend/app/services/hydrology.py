from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

import networkx as nx

MODEL_VERSION = "v2.0-heuristic"
FORECAST_HORIZON = "0-6h"
IST = timezone(timedelta(hours=5, minutes=30))


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def classify_risk_category(risk_score: float) -> tuple[str, str]:
    """Map numeric heuristic risk score (0-100) to (riskCategory, legacy map severity)."""
    if risk_score >= 75.0:
        return "severe", "critical"
    if risk_score >= 50.0:
        return "high", "deep"
    if risk_score >= 25.0:
        return "moderate", "caution"
    return "low", "safe"


def classify_severity(depth_cm: float, tidal_lock_penalty: float = 0.0) -> str:
    """Severity helper retained for citizen report depth categorization."""
    if depth_cm > 40.0 or (tidal_lock_penalty >= 14.0 and depth_cm >= 34.0):
        return "critical"
    if depth_cm >= 20.0:
        return "deep"
    if depth_cm >= 10.0:
        return "caution"
    return "safe"


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def compute_segment_risk(
    *,
    elevation_m: float,
    ground_elevation_m: float | None = None,
    slope_pct: float = 1.0,
    hand_m: float = 3.0,
    dist_to_drainage_m: float = 1200.0,
    impervious_pct: float = 82.0,
    is_coastal_ward: bool = True,
    drainage_data_known: bool = False,
    basin_factor: float = 1.0,
    is_elevated: bool = False,
    rainfall_1h_mm: float = 0.0,
    rainfall_6h_mm: float = 0.0,
    rainfall_24h_mm: float = 0.0,
    forecast_next_6h_mm: float = 0.0,
    tide_height_m: float = 3.0,
    drainage_efficiency_pct: float = 85.0,
    data_freshness: str = "live",
    is_weather_fallback: bool = False,
    citizen_report_depth_cm: float | None = None,
) -> dict[str, Any]:
    """
    Transparent, versioned heuristic urban flood risk index (v2.0-heuristic).
    Combines meteorology (1h/6h/24h + 6h forecast), DEM elevation/slope/HAND,
    imperviousness proxy, drainage coverage uncertainty, and coastal tidal context.
    Does NOT claim calibrated street-level water depth or statistical flood probability.
    """
    prediction_time = datetime.now(IST).isoformat()
    effective_rain = (
        0.50 * max(0.0, rainfall_1h_mm)
        + 0.25 * (max(0.0, rainfall_6h_mm) / 3.0)
        + 0.15 * (max(0.0, rainfall_24h_mm) / 8.0)
        + 0.20 * (max(0.0, forecast_next_6h_mm) / 3.0)
    )
    rain_gate = _clamp((effective_rain / 12.0) ** 0.7, 0.05, 1.0) if effective_rain > 0 else 0.0

    # 1. Meteorological forcing (0 - 38 pts)
    rain_pts = min(38.0, effective_rain * 0.42)

    # 2. Topography: HAND + slope (0 - 28 pts)
    hand_vuln = _clamp((8.0 - hand_m) / 7.5, 0.05, 1.0)
    slope_vuln = _clamp((3.0 - slope_pct) / 2.8, 0.10, 1.0)
    raw_terrain = (18.0 * hand_vuln + 10.0 * slope_vuln) * _clamp(basin_factor, 0.85, 1.30)

    # 3. Land cover imperviousness proxy (0 - 14 pts)
    imp_norm = _clamp((impervious_pct - 35.0) / 55.0, 0.10, 1.0)
    raw_impervious = 14.0 * imp_norm

    # 4. Drainage context & explicit missing-data uncertainty (0 - 12 pts)
    eff_deficit = _clamp((100.0 - drainage_efficiency_pct) / 65.0, 0.0, 1.0)
    uncertainty_buffer = 3.5 if not drainage_data_known else 0.0
    raw_drainage = min(12.0, 8.5 * eff_deficit + uncertainty_buffer)

    # 5. Coastal/tidal context modifier (0 - 14 pts, never primary gauge truth)
    tidal_pts = 0.0
    if (
        not is_elevated
        and tide_height_m >= 4.0
        and (is_coastal_ward or dist_to_drainage_m <= 1800.0)
        and hand_m < 4.5
        and rain_gate > 0.15
    ):
        tide_excess = _clamp((tide_height_m - 3.9) / 1.1, 0.0, 1.0)
        tidal_pts = 14.0 * tide_excess * hand_vuln * rain_gate

    if is_elevated:
        # Elevated flyovers/viaducts shed surface runoff rapidly
        terrain_pts = 1.5 * rain_gate
        impervious_pts = 1.0 * rain_gate
        drainage_pts = 0.5 * rain_gate
        tidal_pts = 0.0
        risk_score = round(_clamp(rain_pts * 0.28 + terrain_pts + impervious_pts + drainage_pts, 0.0, 22.0), 1)
    else:
        terrain_pts = raw_terrain * rain_gate
        impervious_pts = raw_impervious * rain_gate
        drainage_pts = raw_drainage * rain_gate
        # Slight baseline susceptibility (max ~8 pts) on extreme low-HAND basins even in dry state
        dry_baseline = 5.0 * hand_vuln if rain_gate == 0.0 else 0.0
        risk_score = round(
            _clamp(rain_pts + terrain_pts + impervious_pts + drainage_pts + tidal_pts + dry_baseline, 0.0, 100.0),
            1,
        )

    # Missing inputs & honest confidence scoring
    missing_inputs: list[str] = ["imperviousness_10m_lulc_raster"]
    if not drainage_data_known:
        missing_inputs.append("local_swd_drainage_capacity")
    if is_weather_fallback or data_freshness in ("stale", "offline"):
        missing_inputs.append("live_weather_observation")
    if tidal_pts > 0.0:
        missing_inputs.append("official_colaba_tide_gauge")
    if citizen_report_depth_cm is None:
        missing_inputs.append("field_or_sensor_verification")

    if is_weather_fallback or data_freshness in ("stale", "offline") or len(missing_inputs) >= 4:
        confidence = "low"
    elif len(missing_inputs) >= 2:
        confidence = "medium"
    else:
        confidence = "high"

    risk_category, severity = classify_risk_category(risk_score)

    # Conservative screening depth proxy (for transitional vehicle routing compatibility only)
    screening_depth_cm = (
        round(min(8.0, risk_score * 0.22), 1)
        if is_elevated
        else round(min(70.0, risk_score * 0.58), 1)
    )
    if citizen_report_depth_cm is not None and not is_elevated:
        # Unverified reports remain tracked separately; only lightly inform screening proxy
        screening_depth_cm = round(max(screening_depth_cm, 0.5 * screening_depth_cm + 0.5 * citizen_report_depth_cm), 1)

    recovery_mins = 0 if risk_score < 25.0 else int(round(min(240, (risk_score - 15.0) * (1.8 if tidal_pts > 4.0 else 1.0))))

    total_pts = max(1.0, rain_pts + terrain_pts + impervious_pts + drainage_pts + tidal_pts)
    factors = [
        {
            "label": "Rainfall & 6h Forecast",
            "value": f"{rainfall_1h_mm:.1f} mm/hr • 6h {rainfall_6h_mm:.0f}mm • +6h {forecast_next_6h_mm:.0f}mm",
            "impactPct": int(round((rain_pts / total_pts) * 100)),
            "description": "Weighted recent 1h/6h/24h accumulation and next-6h Open-Meteo rainfall.",
        },
        {
            "label": "DEM Terrain & HAND Proxy",
            "value": f"HAND {hand_m:.1f}m • Slope {slope_pct:.1f}%",
            "impactPct": int(round((terrain_pts / total_pts) * 100)),
            "description": (
                "Elevated flyover/bridge deck sheds surface water rapidly."
                if is_elevated
                else "Height Above Nearest Drainage & slope from Copernicus 90m DEM."
            ),
        },
        {
            "label": "Imperviousness & Drainage Context",
            "value": f"{impervious_pct:.0f}% Imperv. • {'Mapped Sump' if drainage_data_known else 'Drainage Unmapped'}",
            "impactPct": int(round(((impervious_pts + drainage_pts) / total_pts) * 100)),
            "description": (
                "Ward-level impervious proxy + documented pumping basin."
                if drainage_data_known
                else "Local SWD capacity unmapped — uncertainty buffer applied."
            ),
        },
        {
            "label": "Coastal Tidal Context",
            "value": f"{tide_height_m:.2f}m (+{tidal_pts:.1f} pts)",
            "impactPct": int(round((tidal_pts / total_pts) * 100)),
            "description": (
                "Contextual outfall slowdown modifier on low-HAND coastal/creek basins."
                if tidal_pts > 0
                else "Below coastal outfall context threshold or inland/elevated corridor."
            ),
        },
    ]

    return {
        "risk_score": risk_score,
        "risk_category": risk_category,
        "confidence": confidence,
        "missing_inputs": missing_inputs,
        "model_version": MODEL_VERSION,
        "prediction_time": prediction_time,
        "forecast_horizon": FORECAST_HORIZON,
        "data_freshness": data_freshness,
        "factors": factors,
        "hand_m": round(hand_m, 2),
        "slope_pct": round(slope_pct, 2),
        "impervious_pct": round(impervious_pct, 1),
        "drainage_data_known": drainage_data_known,
        "tidal_context_pts": round(tidal_pts, 1),
        # Transitional fields for Phase 3/4 routing & emergency modules
        "depth_cm": screening_depth_cm,
        "tidal_lock_penalty": round(tidal_pts, 1),
        "severity": severity,
        "drainage_recovery_mins": recovery_mins,
        "citizen_override_active": citizen_report_depth_cm is not None,
        "twi_contribution_cm": round(terrain_pts, 1),
        "rainfall_contribution_cm": round(rain_pts, 1),
    }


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
    """Compatibility wrapper calling compute_segment_risk with derived HAND fallback."""
    approx_hand = max(0.3, min(12.0, elevation_m - 1.0))
    approx_slope = 2.5 if twi < 6.0 else (1.0 if twi < 10.0 else 0.35)
    return compute_segment_risk(
        elevation_m=elevation_m,
        slope_pct=approx_slope,
        hand_m=approx_hand,
        basin_factor=basin_factor,
        is_elevated=is_elevated,
        rainfall_1h_mm=rainfall_mm_hr,
        rainfall_6h_mm=rainfall_mm_hr * 2.0,
        rainfall_24h_mm=rainfall_mm_hr * 4.0,
        forecast_next_6h_mm=rainfall_mm_hr * 1.5,
        tide_height_m=tide_height_m,
        drainage_efficiency_pct=drainage_efficiency_pct,
        citizen_report_depth_cm=citizen_override_cm,
    )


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
    sensors: list[dict[str, Any]] | None = None,
) -> dict[tuple[str, str], dict[str, Any]]:
    """Evaluate versioned FloodRiskEngine scores, uncertainty, and separated evidence status."""
    from app.services.verification import resolve_corridor_evidence

    r1h = float(telemetry.get("rainfall1hMm", telemetry.get("rainfallMmHr", 0.0)))
    r6h = float(telemetry.get("rainfall6hMm", r1h * 2.0))
    r24h = float(telemetry.get("rainfall24hMm", r1h * 4.0))
    f6h = float(telemetry.get("forecastNext6hMm", r1h * 1.5))
    tide = float(telemetry["tideHeightM"])
    eff = float(telemetry["drainageEfficiencyPct"])
    prov = telemetry.get("provenance", {})
    freshness = str(prov.get("status", "live"))
    is_fallback = bool(prov.get("isFallback", False))
    active_sensors = sensors or []

    results: dict[tuple[str, str], dict[str, Any]] = {}
    for u, v, data in g.edges(data=True):
        u_n, v_n = g.nodes[u], g.nodes[v]
        mid_lat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mid_lng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        ev = resolve_corridor_evidence(mid_lat, mid_lng, reports, active_sensors, radius_m=520.0)
        res = compute_segment_risk(
            elevation_m=float(data.get("elevation_m", 4.0)),
            ground_elevation_m=float(data.get("ground_elevation_m", data.get("elevation_m", 4.0))),
            slope_pct=float(data.get("slope_pct", 1.0)),
            hand_m=float(data.get("hand_m", max(0.5, float(data.get("elevation_m", 4.0)) - 1.0))),
            dist_to_drainage_m=float(data.get("dist_to_drainage_m", 1200.0)),
            impervious_pct=float(data.get("impervious_pct", 82.0)),
            is_coastal_ward=bool(int(data.get("is_coastal_ward", 1))),
            drainage_data_known=bool(int(data.get("drainage_data_known", 0))),
            basin_factor=float(data.get("basin_factor", 1.0)),
            is_elevated=bool(int(data.get("is_elevated", 0))),
            rainfall_1h_mm=r1h,
            rainfall_6h_mm=r6h,
            rainfall_24h_mm=r24h,
            forecast_next_6h_mm=f6h,
            tide_height_m=tide,
            drainage_efficiency_pct=eff,
            data_freshness=freshness,
            is_weather_fallback=is_fallback,
            citizen_report_depth_cm=ev["observed_depth_cm"],
        )
        res["evidence_status"] = ev["evidence_status"]
        res["is_simulated_evidence"] = ev["is_simulated_evidence"]
        results[(u, v)] = res
    return results
