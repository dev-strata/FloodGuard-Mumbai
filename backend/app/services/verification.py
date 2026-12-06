from __future__ import annotations

import math
import re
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
    incidents: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """
    Separate forecast risk from active observational citizen reports AND active operator
    incidents, while keeping simulated virtual sensors strictly isolated as
    `SIMULATED_SCENARIO_CORRELATION`.
    """
    best_status = "predicted_risk"
    best_rank = 0
    best_report_depth_cm: float | None = None
    active_report_count = 0
    sim_active = False
    sim_depth_cm: float | None = None
    hazard_types: list[str] = []
    report_warnings: list[str] = []
    incident_warnings: list[str] = []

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
            ht = str(r.get("hazardType") or "waterlogging")
            if ht not in hazard_types:
                hazard_types.append(ht)
            loc_lbl = str(r.get("locationName") or "Nearby segment")
            report_warnings.append(f"{ev_status.upper()} {ht.replace('_', ' ')}: {loc_lbl}")
            if not r.get("depthUnknown") and r.get("reportedDepthCm") is not None:
                d = float(r["reportedDepthCm"])
                if best_report_depth_cm is None or d > best_report_depth_cm:
                    best_report_depth_cm = d

    for inc in (incidents or []):
        if inc.get("isSimulated"):
            continue
        st = str(inc.get("status", "new"))
        if st in ("resolved", "rejected"):
            continue
        if _geodesic_m(lat, lng, float(inc["lat"]), float(inc["lng"])) <= radius_m:
            ev_cls = str(inc.get("evidenceClassification", "predicted_risk"))
            rank = EVIDENCE_RANK.get(ev_cls, 0)
            if rank > best_rank:
                best_rank = rank
                best_status = ev_cls
            incident_warnings.append(f"Incident ({st}, {ev_cls}): {inc.get('title', 'Flood incident')}")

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
        "hazard_types": hazard_types,
        "report_warnings": report_warnings[:4],
        "incident_warnings": incident_warnings[:4],
    }


def _is_blocking_incident(inc: dict[str, Any]) -> bool:
    if inc.get("isSimulated"):
        return False
    st = str(inc.get("status", "new"))
    if st in ("resolved", "rejected"):
        return False
    if str(inc.get("evidenceClassification", "")) != "verified":
        return False
    text = f"{inc.get('title', '')} {inc.get('triggerReason', '')} {inc.get('assignedTask', '')}".lower()
    if any(kw in text for kw in ("closure", "closed", "blocked", "barricade", "impassable", "subway")):
        return True
    return str(inc.get("severity", "")) == "severe"


def _is_blocking_report(rep: dict[str, Any]) -> bool:
    if str(rep.get("evidenceStatus", "")) != "verified":
        return False
    if str(rep.get("operationalStatus", "active")) == "resolved":
        return False
    ht = str(rep.get("hazardType", "waterlogging"))
    sev = str(rep.get("severity", ""))
    depth = rep.get("reportedDepthCm")
    if ht == "road_closure":
        return True
    if ht == "subway_flood" and (sev in ("deep", "critical") or (depth is not None and float(depth) >= 25.0)):
        return True
    if sev == "critical" or (not rep.get("depthUnknown") and depth is not None and float(depth) >= 40.0):
        return True
    return False


_ROAD_STOPWORDS = {
    "road", "rd", "marg", "street", "st", "lane", "ln", "avenue", "ave", "highway",
    "hwy", "expressway", "flyover", "bridge", "circle", "junction", "jn", "entry",
    "exit", "approach", "near", "nr", "opp", "opposite", "east", "west", "north",
    "south", "mumbai", "sub", "subway", "underpass", "tunnel", "closure", "closed",
    "flood", "flooding", "waterlogging", "barricade", "barricaded", "side", "corridor",
    "northbound", "southbound", "eastbound", "westbound", "ramp", "sector", "block",
}

_ROAD_ABBREV_MAP = (
    (r"\bs\.?\s*v\.?\s*(road|rd|marg)?\b", "swami vivekanand road"),
    (r"\bw\.?\s*e\.?\s*h\.?\b", "western express highway"),
    (r"\be\.?\s*e\.?\s*h\.?\b", "eastern express highway"),
    (r"\bl\.?\s*b\.?\s*s\.?\b", "lal bahadur shastri"),
    (r"\bm\.?\s*g\.?\b", "mahatma gandhi"),
    (r"\bj\.?\s*v\.?\s*l\.?\s*r\.?\b", "jogeshwari vikhroli link road"),
)


def _normalize_road_tokens(text: str) -> frozenset[str]:
    low = (text or "").lower()
    for pattern, repl in _ROAD_ABBREV_MAP:
        low = re.sub(pattern, repl, low)
    low = re.sub(r"[^a-z0-9\s]", " ", low)
    tokens = [t for t in low.split() if len(t) >= 2 and t not in _ROAD_STOPWORDS]
    return frozenset(tokens)


def _edge_unit_vector(line: Any) -> tuple[float, float] | None:
    try:
        coords = list(line.coords)
        if len(coords) < 2:
            return None
        dx = float(coords[-1][0]) - float(coords[0][0])
        dy = float(coords[-1][1]) - float(coords[0][1])
        mag = math.hypot(dx, dy)
        if mag < 1e-6:
            return None
        return (dx / mag, dy / mag)
    except Exception:
        return None


def _direction_hint_vector(text_lower: str) -> tuple[float, float] | None:
    if "northbound" in text_lower or "north bound" in text_lower:
        return (0.0, 1.0)
    if "southbound" in text_lower or "south bound" in text_lower:
        return (0.0, -1.0)
    if "eastbound" in text_lower or "east bound" in text_lower:
        return (1.0, 0.0)
    if "westbound" in text_lower or "west bound" in text_lower:
        return (-1.0, 0.0)
    return None


def map_closures_and_incidents_with_ambiguity(
    g: nx.DiGraph | nx.MultiDiGraph,
    reports: list[dict[str, Any]],
    incidents: list[dict[str, Any]] | None = None,
    *,
    max_snap_m: float = 320.0,
) -> tuple[dict[Any, dict[str, Any]], list[dict[str, Any]]]:
    """
    Spatially snap verified road closures, severe verified flood hazards, and active
    incidents onto matching graph segments in metric UTM 43N using:
      1. Explicit edgeId match
      2. Structure compatibility (protecting elevated bridge_deck vs subway/ground)
      3. Road name/corridor match (up to `max_snap_m`)
      4. Strict direct roadway proximity (<=45m) without hijacking unrelated arterials
      5. Opposite-direction divided one-way carriageway pairing by corridor geometry & name
    Unresolved closures outside direct match thresholds are returned in `ambiguous_closures`
    so routing avoids fabricating false closures or false safety.
    """
    from app.services.routing import edge_linestring_utm43n, project_point_utm43n

    is_multi = isinstance(g, nx.MultiDiGraph)
    edge_records: list[tuple[Any, dict[str, Any], Any]] = []
    iter_e = g.edges(keys=True, data=True) if is_multi else ((u, v, 0, d) for u, v, d in g.edges(data=True))
    for u, v, k, data in iter_e:
        hkey = (u, v, k) if is_multi else (u, v)
        s_class = str(data.get("structure_class", "bridge_deck" if int(data.get("is_elevated", 0)) == 1 else "surface"))
        line = edge_linestring_utm43n(g, u, v, data)
        raw_name = str(data.get("name", "") or "")
        edge_records.append(
            (
                hkey,
                {
                    "u": u,
                    "v": v,
                    "edge_id": str(data.get("edge_id", f"{u}__{v}")),
                    "s_class": s_class,
                    "highway": str(data.get("highway", "primary") or "primary"),
                    "name": raw_name,
                    "name_tokens": _normalize_road_tokens(raw_name),
                    "vec": _edge_unit_vector(line),
                },
                line,
            )
        )

    per_edge: dict[Any, dict[str, Any]] = {}
    ambiguous_closures: list[dict[str, Any]] = []

    def _entry(hkey: Any) -> dict[str, Any]:
        return per_edge.setdefault(
            hkey,
            {
                "is_hard_blocked": False,
                "block_reasons": [],
                "incident_warnings": [],
                "report_warnings": [],
                "corroborated_reports": [],
                "verified_hazards": [],
            },
        )

    def _pair_divided_carriageways(
        best_hkey: Any,
        best_meta: dict[str, Any],
        best_line: Any,
        best_d: float,
        pool: list[tuple[Any, dict[str, Any], Any, float, int]],
        dir_hint: tuple[float, float] | None,
        radius_limit: float,
    ) -> list[tuple[Any, float]]:
        matched = [(best_hkey, best_d)]
        if dir_hint is not None:
            # Explicit single-direction closure (e.g., northbound): do not close opposite carriageway
            return matched

        best_vec = best_meta.get("vec")
        best_tokens = best_meta.get("name_tokens") or frozenset()
        for hkey, meta, line, d, _score in pool:
            if hkey == best_hkey:
                continue
            if meta["s_class"] != best_meta["s_class"]:
                continue
            # 1. Exact reverse edge on a two-way segment
            if meta["u"] == best_meta["v"] and meta["v"] == best_meta["u"] and abs(d - best_d) <= 25.0:
                matched.append((hkey, d))
                continue
            # 2. Separate parallel divided one-way carriageway (distinct OSM node IDs)
            cand_tokens = meta.get("name_tokens") or frozenset()
            same_named = bool(best_tokens and cand_tokens and best_tokens == cand_tokens)
            both_unnamed_close = (not best_tokens and not cand_tokens and abs(d - best_d) <= 25.0 and best_line.distance(line) <= 30.0)
            if not (same_named or both_unnamed_close):
                continue
            cand_vec = meta.get("vec")
            opposite_dir = (
                best_vec is not None
                and cand_vec is not None
                and (best_vec[0] * cand_vec[0] + best_vec[1] * cand_vec[1]) <= -0.5
            )
            if opposite_dir and d <= radius_limit and abs(d - best_d) <= 45.0 and best_line.distance(line) <= 45.0:
                matched.append((hkey, d))
        return matched

    def _target_edges_for_point(
        lat: float,
        lng: float,
        primary_label: str,
        full_text: str,
        radius_limit: float,
        *,
        explicit_edge_id: str | None = None,
        hazard_type: str = "",
    ) -> tuple[list[tuple[Any, float]], dict[str, Any] | None]:
        pt = project_point_utm43n(lat, lng)
        full_lower = full_text.lower()
        mentions_bridge = any(kw in full_lower for kw in ("flyover", "bridge", "sea link", "elevated", "freeway", "skywalk"))
        mentions_subway = hazard_type == "subway_flood" or any(kw in full_lower for kw in ("subway", "underpass", "tunnel"))
        mentions_side_street = any(
            kw in full_lower
            for kw in ("lane", "gully", "gali", "bylane", "by-lane", "side street", "internal road", "service road", "cross road", "cross rd")
        )
        dir_hint = _direction_hint_vector(full_lower)

        # 1. Explicit edgeId match (strongest binding)
        if explicit_edge_id:
            for hkey, meta, line in edge_records:
                if meta["edge_id"] == str(explicit_edge_id):
                    d_ex = float(pt.distance(line))
                    pool_all = [
                        (hk, mt, ln, float(pt.distance(ln)), 1)
                        for hk, mt, ln in edge_records
                        if float(pt.distance(ln)) <= radius_limit
                    ]
                    return _pair_divided_carriageways(hkey, meta, line, d_ex, pool_all, dir_hint, radius_limit), None

        label_tokens = _normalize_road_tokens(primary_label)
        text_tokens = _normalize_road_tokens(full_text)

        raw_candidates: list[tuple[Any, dict[str, Any], Any, float, int]] = []
        for hkey, meta, line in edge_records:
            d = float(pt.distance(line))
            if d > radius_limit:
                continue
            edge_tokens = meta["name_tokens"]
            overlap_primary = len(label_tokens & edge_tokens) if edge_tokens else 0
            overlap_full = len(text_tokens & edge_tokens) if edge_tokens else 0
            score = overlap_primary * 3 + overlap_full
            raw_candidates.append((hkey, meta, line, d, score))

        if not raw_candidates:
            return [], {
                "label": primary_label or "Unmapped closure",
                "lat": round(lat, 6),
                "lng": round(lng, 6),
                "hazardType": hazard_type or "closure",
                "nearestCandidateName": None,
                "nearestDistanceM": None,
                "reason": f"No covered arterial OSM segment within {int(radius_limit)}m; manual verification required.",
            }

        # 2. Structure compatibility guard (subway/ground never hits bridge_deck unless explicitly identified)
        if mentions_subway and not mentions_bridge:
            pool = [c for c in raw_candidates if c[1]["s_class"] != "bridge_deck"]
        elif mentions_bridge:
            pool = list(raw_candidates)
        else:
            pool = [c for c in raw_candidates if c[1]["s_class"] != "bridge_deck" or c[4] > 0]

        if not pool:
            nearest = min(raw_candidates, key=lambda x: x[3])
            return [], {
                "label": primary_label or "Subway / ground closure",
                "lat": round(lat, 6),
                "lng": round(lng, 6),
                "hazardType": hazard_type or "closure",
                "nearestCandidateName": nearest[1]["name"] or None,
                "nearestDistanceM": round(nearest[3], 1),
                "reason": f"Only elevated deck ({nearest[1]['name'] or 'flyover'}) nearby; surface/subway closure not applied to elevated deck.",
            }

        # If subway/underpass report matches an underpass/tunnel edge explicitly, prefer it cleanly
        if mentions_subway:
            underpass_pool = [c for c in pool if c[1]["s_class"] in ("underpass", "tunnel")]
            if underpass_pool:
                pool = underpass_pool

        # 3. Road-name matched candidates (strong corridor match within radius_limit)
        named_matches = [c for c in pool if c[4] > 0]
        if named_matches:
            def _name_rank(c: tuple[Any, dict[str, Any], Any, float, int]) -> tuple[int, float]:
                dir_bonus = 0
                if dir_hint is not None and c[1].get("vec") is not None:
                    dot = dir_hint[0] * c[1]["vec"][0] + dir_hint[1] * c[1]["vec"][1]
                    dir_bonus = 100 if dot > 0.35 else (-100 if dot < -0.35 else 0)
                return (dir_bonus + c[4] * 10, -c[3])

            best_hkey, best_meta, best_line, best_d, _score = max(named_matches, key=_name_rank)
            return _pair_divided_carriageways(best_hkey, best_meta, best_line, best_d, pool, dir_hint, radius_limit), None

        # 4. Unnamed or unmapped road name: allow ONLY strict on-road proximity (<= 45m),
        #    and protect trunk/motorway arterials from unrelated side-street / subway pins.
        nearest_hkey, nearest_meta, nearest_line, nearest_d, _ = min(pool, key=lambda x: x[3])
        if nearest_d <= 45.0:
            if (mentions_side_street and nearest_d > 15.0) or (
                mentions_subway and nearest_meta["s_class"] not in ("underpass", "tunnel") and nearest_meta["highway"] in ("motorway", "trunk") and nearest_d > 15.0
            ):
                return [], {
                    "label": primary_label or "Side-street / subway closure",
                    "lat": round(lat, 6),
                    "lng": round(lng, 6),
                    "hazardType": hazard_type or "closure",
                    "nearestCandidateName": nearest_meta["name"] or None,
                    "nearestDistanceM": round(nearest_d, 1),
                    "reason": (
                        f"Ambiguous mapping: '{primary_label}' refers to local side-street/subway not in arterial graph; "
                        f"did not hijack {nearest_meta['name'] or 'nearby trunk road'} ({nearest_d:.0f}m away)."
                    ),
                }
            # Direct on-road pin (<= 45m): prefer directional match if specified among close candidates
            close_pool = [c for c in pool if c[3] <= 45.0]
            if dir_hint is not None and close_pool:
                close_pool.sort(
                    key=lambda c: (
                        -(dir_hint[0] * c[1]["vec"][0] + dir_hint[1] * c[1]["vec"][1]) if c[1].get("vec") else 0.0,
                        c[3],
                    )
                )
                nearest_hkey, nearest_meta, nearest_line, nearest_d, _ = close_pool[0]
            return _pair_divided_carriageways(nearest_hkey, nearest_meta, nearest_line, nearest_d, pool, dir_hint, radius_limit), None

        # 5. Beyond direct carriageway width (> 45m) with no road-name match -> AMBIGUOUS (do not snap arbitrary arterial!)
        return [], {
            "label": primary_label or "Unmapped road closure",
            "lat": round(lat, 6),
            "lng": round(lng, 6),
            "hazardType": hazard_type or "closure",
            "nearestCandidateName": nearest_meta["name"] or None,
            "nearestDistanceM": round(nearest_d, 1),
            "reason": (
                f"Ambiguous corridor mapping: '{primary_label}' ({nearest_d:.0f}m from nearest mapped arterial "
                f"'{nearest_meta['name'] or 'OSM segment'}') lacks road-name or edgeId confirmation."
            ),
        }

    for rep in reports:
        ev_status = str(rep.get("evidenceStatus", "reported"))
        op_status = str(rep.get("operationalStatus", "active"))
        if ev_status == "rejected" or op_status == "resolved":
            continue
        loc_name = str(rep.get("locationName", "") or "")
        loc_text = f"{loc_name} {rep.get('description', '')}"
        ht = str(rep.get("hazardType", "waterlogging"))
        hard_block = _is_blocking_report(rep)
        matched, amb = _target_edges_for_point(
            float(rep["lat"]),
            float(rep["lng"]),
            loc_name,
            loc_text,
            max_snap_m,
            explicit_edge_id=rep.get("edgeId"),
            hazard_type=ht,
        )
        if amb is not None and (hard_block or ev_status == "verified"):
            amb["id"] = str(rep.get("id", ""))
            amb["evidenceStatus"] = ev_status
            ambiguous_closures.append(amb)
            continue
        if not matched:
            continue
        reason = f"Operator-verified {ht.replace('_', ' ')}: {rep.get('locationName', 'Corridor')}"
        for hkey, _d in matched:
            e = _entry(hkey)
            if hard_block:
                e["is_hard_blocked"] = True
                if reason not in e["block_reasons"]:
                    e["block_reasons"].append(reason)
            elif ev_status == "verified":
                e["verified_hazards"].append(reason)
            elif ev_status == "corroborated":
                e["corroborated_reports"].append(f"Corroborated {ht.replace('_', ' ')}: {rep.get('locationName', 'Corridor')}")
            else:
                e["report_warnings"].append(f"Unverified report ({ht.replace('_', ' ')}): {rep.get('locationName', 'Corridor')}")

    for inc in (incidents or []):
        if inc.get("isSimulated"):
            continue
        st = str(inc.get("status", "new"))
        if st in ("resolved", "rejected"):
            continue
        loc_name = str(inc.get("locationName", "") or inc.get("title", "") or "")
        inc_text = f"{inc.get('title', '')} {inc.get('locationName', '')} {inc.get('triggerReason', '')}"
        hard_block = _is_blocking_incident(inc)
        matched, amb = _target_edges_for_point(
            float(inc["lat"]),
            float(inc["lng"]),
            loc_name,
            inc_text,
            max_snap_m,
            explicit_edge_id=inc.get("edgeId"),
            hazard_type="subway_flood" if "subway" in inc_text.lower() else "road_closure",
        )
        if amb is not None and (hard_block or str(inc.get("evidenceClassification", "")) == "verified"):
            amb["id"] = str(inc.get("id", ""))
            amb["evidenceStatus"] = str(inc.get("evidenceClassification", "verified"))
            ambiguous_closures.append(amb)
            continue
        if not matched:
            continue
        reason = f"Active verified incident ({st}): {inc.get('title', 'Road restriction')}"
        for hkey, _d in matched:
            e = _entry(hkey)
            if hard_block:
                e["is_hard_blocked"] = True
                if reason not in e["block_reasons"]:
                    e["block_reasons"].append(reason)
            else:
                e["incident_warnings"].append(f"Incident ({st}, {inc.get('evidenceClassification', 'reported')}): {inc.get('title', 'Incident')}")

    return per_edge, ambiguous_closures


def map_closures_and_incidents_to_graph(
    g: nx.DiGraph | nx.MultiDiGraph,
    reports: list[dict[str, Any]],
    incidents: list[dict[str, Any]] | None = None,
    *,
    max_snap_m: float = 320.0,
) -> dict[Any, dict[str, Any]]:
    per_edge, _amb = map_closures_and_incidents_with_ambiguity(g, reports, incidents, max_snap_m=max_snap_m)
    return per_edge


# ---------------------------------------------------------------------------
# Multi-Signal Zone Verification Engine (0-100) + pHash Duplicate Blocking
# ---------------------------------------------------------------------------

import base64
import hashlib
import io
from collections import Counter

_RECENT_PHOTO_HASHES: list[dict[str, Any]] = []
_TRUST_SCORE_CACHE: dict[str, dict[str, Any]] = {}
_PHASH_MAX_HAMMING = 6
_PHASH_HISTORY_LIMIT = 300


def _decode_photo_bytes(photo_base64: str | None) -> bytes | None:
    if not photo_base64 or not isinstance(photo_base64, str):
        return None
    raw = photo_base64.strip()
    if not raw:
        return None
    if "," in raw and raw.startswith("data:"):
        raw = raw.split(",", 1)[1]
    try:
        return base64.b64decode(raw, validate=False)
    except Exception:
        return None


def _compute_image_fingerprint(img_bytes: bytes) -> tuple[int | None, str]:
    """Compute 64-bit dHash with Pillow; fall back safely to SHA-256 if Pillow is unavailable."""
    sha = hashlib.sha256(img_bytes).hexdigest()
    try:
        from PIL import Image  # type: ignore

        with Image.open(io.BytesIO(img_bytes)) as img:
            gray = img.convert("L").resize((9, 8))
            pixels = list(gray.getdata())
        bits = 0
        for row in range(8):
            offset = row * 9
            for col in range(8):
                bits = (bits << 1) | (1 if pixels[offset + col] > pixels[offset + col + 1] else 0)
        return bits, sha
    except Exception:
        return None, sha


def _salted_reporter_hash(raw_identifier: str) -> str:
    return hashlib.sha256(f"fg-mumbai-quorum:{raw_identifier}".encode("utf-8")).hexdigest()[:24]


def _severity_bucket(report: dict[str, Any]) -> str:
    sev = str(report.get("severity") or "").lower().strip()
    if sev in ("high", "critical", "severe"):
        return "high"
    if sev in ("moderate", "medium"):
        return "moderate"
    if sev in ("low", "minor"):
        return "low"
    depth = report.get("reportedDepthCm")
    if isinstance(depth, (int, float)):
        if depth >= 35:
            return "high"
        if depth >= 15:
            return "moderate"
    ht = str(report.get("hazardType") or "waterlogging")
    return "high" if ht in ("subway_flood", "road_closure") else "moderate"


def attach_default_trust_fields(report: dict[str, Any]) -> dict[str, Any]:
    """Ensure every report includes trust fields, using cached scores or graceful defaults."""
    rep_id = str(report.get("id") or "")
    cached = _TRUST_SCORE_CACHE.get(rep_id)
    if cached:
        return {**report, **cached}
    if "trustScore" in report and "verificationTier" in report and "trustBreakdown" in report:
        return report

    ev = str(report.get("evidenceStatus") or "reported")
    if ev == "verified":
        score, tier = 82, "VERIFIED"
    elif ev == "corroborated":
        score, tier = 60, "PENDING_AUDIT"
    else:
        score, tier = 28, "UNVERIFIED"
    return {
        **report,
        "trustScore": report.get("trustScore", score),
        "verificationTier": report.get("verificationTier", tier),
        "trustBreakdown": report.get(
            "trustBreakdown",
            {"zoneConsensusPts": 8, "photoIntegrityPts": 10, "crossSignalPts": max(0, score - 18)},
        ),
        "trustFlags": report.get("trustFlags", []),
        "aiForensics": report.get(
            "aiForensics",
            {
                "aiVerdict": "NO_PHOTO",
                "syntheticRiskScore": 0,
                "forensicEngine": "LOCAL_EXIF_C2PA_FORENSICS",
                "forensicSignals": [],
            },
        ),
    }


def cache_report_trust(report_id: str, trust_data: dict[str, Any]) -> None:
    if report_id:
        _TRUST_SCORE_CACHE[report_id] = trust_data


async def compute_report_trust_score(
    report: dict[str, Any],
    *,
    active_reports: list[dict[str, Any]] | None = None,
    reporter_id: str | None = None,
    capture_source: str = "none",
    captured_at: str | None = None,
    photo_base64: str | None = None,
    rainfall_mm_hr: float | None = None,
    traffic_snapshot: dict[str, Any] | None = None,
    rail_snapshot: dict[str, Any] | None = None,
    image_metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute Multi-Signal Zone Verification Trust Score (0-100) for a citizen flood report."""
    now = datetime.now(IST)
    trust_flags: list[str] = []

    lat = float(report.get("lat", 19.0760))
    lng = float(report.get("lng", 72.8777))
    ward = str(report.get("ward") or "").strip().upper()
    loc_name = str(report.get("locationName") or "").lower()
    report_id = str(report.get("id") or "")

    # 1. Zone Consensus / Crowd Quorum (40 pts max)
    own_raw = reporter_id or str(report.get("creatorTokenHash") or report.get("clientReportId") or report_id or "anon")
    own_hash = _salted_reporter_hash(own_raw)
    own_sev = _severity_bucket(report)

    quorum_by_reporter: dict[str, str] = {own_hash: own_sev}
    for other in (active_reports or []):
        if str(other.get("operationalStatus") or "active") == "resolved":
            continue
        if str(other.get("evidenceStatus") or "reported") == "rejected":
            continue
        o_time = _parse_ts(str(other.get("createdAt") or ""), now)
        if abs((now - o_time).total_seconds()) > 30 * 60:
            continue
        o_ward = str(other.get("ward") or "").strip().upper()
        o_lat = float(other.get("lat", 0.0))
        o_lng = float(other.get("lng", 0.0))
        same_ward = bool(ward and o_ward and ward == o_ward)
        within_500m = _geodesic_m(lat, lng, o_lat, o_lng) <= 500.0
        if not (same_ward or within_500m):
            continue
        o_raw = str(
            other.get("creatorTokenHash")
            or other.get("clientReportId")
            or other.get("id")
            or ""
        )
        if not o_raw:
            continue
        o_hash = _salted_reporter_hash(o_raw)
        if o_hash not in quorum_by_reporter:
            quorum_by_reporter[o_hash] = _severity_bucket(other)

    unique_count = len(quorum_by_reporter)
    sev_counts = Counter(quorum_by_reporter.values())
    top_sev_count = sev_counts.most_common(1)[0][1] if sev_counts else 1
    agreement_ratio = top_sev_count / max(1, unique_count)
    matching_own = sev_counts.get(own_sev, 1)

    if unique_count >= 4 or (unique_count >= 3 and agreement_ratio >= 0.70):
        zone_consensus_pts = 40
        trust_flags.append("CROWD_CORROBORATED")
    elif unique_count >= 2 and matching_own >= 2:
        zone_consensus_pts = 26
    else:
        zone_consensus_pts = 8

    # 2. Photo & Metadata Integrity (25 pts max)
    in_mumbai = 18.85 <= lat <= 19.35 and 72.70 <= lng <= 73.05
    cap_dt = _parse_ts(captured_at, now) if captured_at else now
    is_recent = abs((now - cap_dt).total_seconds()) <= 30 * 60
    geofence_recency_pts = 10 if (in_mumbai and is_recent) else 0
    live_cam_pts = 0
    if capture_source == "live_camera":
        live_cam_pts = 5
        trust_flags.append("LIVE_CAMERA_CAPTURE")

    phash_pts = 0
    duplicate_photo = False
    img_bytes = _decode_photo_bytes(photo_base64 or report.get("photoBase64"))
    if img_bytes:
        dhash, sha = _compute_image_fingerprint(img_bytes)
        for prev in _RECENT_PHOTO_HASHES:
            if report_id and prev.get("reportId") == report_id:
                continue
            prev_dhash = prev.get("dhash")
            if dhash is not None and prev_dhash is not None:
                if (dhash ^ prev_dhash).bit_count() <= _PHASH_MAX_HAMMING:
                    duplicate_photo = True
                    break
            elif prev.get("sha") == sha:
                duplicate_photo = True
                break

        if duplicate_photo:
            trust_flags.append("DUPLICATE_PHOTO_DETECTED")
        else:
            phash_pts = 10
            _RECENT_PHOTO_HASHES.append({"reportId": report_id, "dhash": dhash, "sha": sha})
            if len(_RECENT_PHOTO_HASHES) > _PHASH_HISTORY_LIMIT:
                del _RECENT_PHOTO_HASHES[0]

    photo_integrity_pts = 0 if duplicate_photo else min(25, geofence_recency_pts + live_cam_pts + phash_pts)

    from app.services.ai_forensics import analyze_report_image

    ai_forensics = await analyze_report_image(
        photo_base64 or report.get("photoBase64"),
        claim_context={
            "locationName": report.get("locationName"),
            "hazardType": report.get("hazardType"),
            "captureSource": capture_source,
            "imageMetadata": image_metadata,
        },
    )
    ai_suspected = ai_forensics.get("aiVerdict") == "SUSPECTED_AI_SYNTHETIC"
    if ai_suspected:
        photo_integrity_pts = 0
        if "AI_GENERATED_SUSPECTED" not in trust_flags:
            trust_flags.append("AI_GENERATED_SUSPECTED")

    # 3. Cross-Signal Corroboration (35 pts max)
    rain_pts = 0
    rain_val = rainfall_mm_hr
    if rain_val is None:
        try:
            from app.services.weather_tide import resolve_telemetry

            telem = await resolve_telemetry()
            raw_rain = telem.get("rainfallMmHr")
            rain_val = float(raw_rain) if raw_rain is not None else None
        except Exception:
            rain_val = None

    if rain_val is not None:
        if rain_val >= 40.0:
            rain_pts = 20
        elif rain_val >= 15.0:
            rain_pts = 15
        elif rain_val <= 0.0:
            rain_pts = 0
            trust_flags.append("DRY_WEATHER_MISMATCH")

    traffic_pts = 0
    t_snap = traffic_snapshot
    if t_snap is None:
        try:
            from app.routers.traffic import get_traffic_incidents_snapshot

            t_snap = await get_traffic_incidents_snapshot()
        except Exception:
            t_snap = {"incidents": []}
    for inc in (t_snap or {}).get("incidents", []) or []:
        i_lat, i_lng = inc.get("lat"), inc.get("lng")
        if isinstance(i_lat, (int, float)) and isinstance(i_lng, (int, float)):
            if _geodesic_m(lat, lng, float(i_lat), float(i_lng)) <= 1500.0:
                traffic_pts = 10
                break
        text_blob = f"{inc.get('from', '')} {inc.get('to', '')} {inc.get('description', '')}".lower()
        if loc_name and any(tok in text_blob for tok in loc_name.split()[:2] if len(tok) > 3):
            traffic_pts = 10
            break

    rail_pts = 0
    r_snap = rail_snapshot
    if r_snap is None:
        try:
            from app.routers.rail import get_rail_status_snapshot

            r_snap = await get_rail_status_snapshot()
        except Exception:
            r_snap = {"corridors": []}
    for corr in (r_snap or {}).get("corridors", []) or []:
        c_status = str(corr.get("status") or "normal").lower()
        delay_min = int(corr.get("delayMinutes") or 0)
        if c_status != "normal" or delay_min > 0:
            stations = [str(s).lower() for s in (corr.get("stations") or [])]
            if not loc_name or any(st in loc_name for st in stations) or c_status in ("disrupted", "suspended", "delayed"):
                rail_pts = 5
                break

    cross_signal_pts = min(35, rain_pts + traffic_pts + rail_pts)

    total_score = min(100, max(0, zone_consensus_pts + photo_integrity_pts + cross_signal_pts))
    if duplicate_photo:
        total_score = min(total_score, 35)
    if ai_suspected:
        total_score = min(total_score, 30)

    if total_score >= 75:
        tier = "VERIFIED"
    elif total_score >= 45:
        tier = "PENDING_AUDIT"
    else:
        tier = "UNVERIFIED"

    return {
        "trustScore": total_score,
        "verificationTier": tier,
        "trustBreakdown": {
            "zoneConsensusPts": zone_consensus_pts,
            "photoIntegrityPts": photo_integrity_pts,
            "crossSignalPts": cross_signal_pts,
        },
        "trustFlags": trust_flags,
        "aiForensics": ai_forensics,
    }
