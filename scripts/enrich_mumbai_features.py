"""
Offline Geospatial Feature Enrichment for Greater Mumbai (Phase 2)
==================================================================
Enriches the verified 1,183-node / 1,968-edge GraphML (backend/data/mumbai_roads.graphml)
and hotspots WITHOUT re-running Overpass or requiring Earthdata logins:
  1. Fetches real Copernicus 90m DEM elevations via no-key Open-Meteo Elevation API
     (batched with retry + local cache in backend/data/dem_elevation_cache.json).
  2. Computes real node/edge elevation_m, terrain slope_pct, and transparent HAND proxy
     (Height Above Nearest Drainage) relative to Mithi River, Mumbai creeks & coastline.
  3. Maps all 24 official BMC wards with coastal flags and documented ward-level
     imperviousness proxy (ESA WorldCover-informed baseline).
  4. Flags drainage coverage honestly (drainage_data_known: bool) based on proximity
     to documented BMC pumping stations / major outfalls (unmapped local drains = uncertain).
  5. Writes backend/data/geospatial_manifest.json with full source/licence/limitations.
"""

from __future__ import annotations

import json
import math
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import networkx as nx

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "backend" / "data"
GRAPH_PATH = DATA_DIR / "mumbai_roads.graphml"
HOTSPOTS_PATH = DATA_DIR / "mumbai_hotspots.geojson"
DEM_CACHE_PATH = DATA_DIR / "dem_elevation_cache.json"
MANIFEST_PATH = DATA_DIR / "geospatial_manifest.json"
WARDS_PATH = DATA_DIR / "mumbai_wards.json"

IST = timezone(timedelta(hours=5, minutes=30))

# Official 24 BMC Administrative Wards: (ward, region, lat, lng, is_coastal, impervious_pct)
BMC_24_WARDS: list[dict[str, Any]] = [
    {"ward": "A", "region": "Island City", "lat": 18.9280, "lng": 72.8320, "is_coastal": True, "impervious_pct": 86},
    {"ward": "B", "region": "Island City", "lat": 18.9570, "lng": 72.8365, "is_coastal": True, "impervious_pct": 91},
    {"ward": "C", "region": "Island City", "lat": 18.9490, "lng": 72.8255, "is_coastal": True, "impervious_pct": 92},
    {"ward": "D", "region": "Island City", "lat": 18.9635, "lng": 72.8085, "is_coastal": True, "impervious_pct": 78},
    {"ward": "E", "region": "Island City", "lat": 18.9765, "lng": 72.8330, "is_coastal": True, "impervious_pct": 89},
    {"ward": "F/S", "region": "Island City", "lat": 19.0055, "lng": 72.8455, "is_coastal": True, "impervious_pct": 87},
    {"ward": "F/N", "region": "Island City", "lat": 19.0355, "lng": 72.8590, "is_coastal": True, "impervious_pct": 85},
    {"ward": "G/S", "region": "Island City", "lat": 18.9990, "lng": 72.8220, "is_coastal": True, "impervious_pct": 86},
    {"ward": "G/N", "region": "Island City", "lat": 19.0270, "lng": 72.8400, "is_coastal": True, "impervious_pct": 88},
    {"ward": "H/E", "region": "Western Suburbs", "lat": 19.0715, "lng": 72.8580, "is_coastal": True, "impervious_pct": 85},
    {"ward": "H/W", "region": "Western Suburbs", "lat": 19.0675, "lng": 72.8320, "is_coastal": True, "impervious_pct": 82},
    {"ward": "K/E", "region": "Western Suburbs", "lat": 19.1180, "lng": 72.8660, "is_coastal": False, "impervious_pct": 86},
    {"ward": "K/W", "region": "Western Suburbs", "lat": 19.1200, "lng": 72.8340, "is_coastal": True, "impervious_pct": 84},
    {"ward": "P/S", "region": "Western Suburbs", "lat": 19.1600, "lng": 72.8480, "is_coastal": True, "impervious_pct": 79},
    {"ward": "P/N", "region": "Western Suburbs", "lat": 19.1880, "lng": 72.8450, "is_coastal": True, "impervious_pct": 80},
    {"ward": "R/S", "region": "Western Suburbs", "lat": 19.2060, "lng": 72.8520, "is_coastal": True, "impervious_pct": 78},
    {"ward": "R/C", "region": "Western Suburbs", "lat": 19.2310, "lng": 72.8540, "is_coastal": True, "impervious_pct": 74},
    {"ward": "R/N", "region": "Western Suburbs", "lat": 19.2530, "lng": 72.8590, "is_coastal": True, "impervious_pct": 75},
    {"ward": "L", "region": "Eastern Suburbs", "lat": 19.0810, "lng": 72.8850, "is_coastal": False, "impervious_pct": 89},
    {"ward": "M/E", "region": "Eastern Suburbs", "lat": 19.0520, "lng": 72.9270, "is_coastal": True, "impervious_pct": 83},
    {"ward": "M/W", "region": "Eastern Suburbs", "lat": 19.0590, "lng": 72.8980, "is_coastal": False, "impervious_pct": 84},
    {"ward": "N", "region": "Eastern Suburbs", "lat": 19.0850, "lng": 72.9120, "is_coastal": True, "impervious_pct": 83},
    {"ward": "S", "region": "Eastern Suburbs", "lat": 19.1280, "lng": 72.9260, "is_coastal": True, "impervious_pct": 70},
    {"ward": "T", "region": "Eastern Suburbs", "lat": 19.1710, "lng": 72.9480, "is_coastal": True, "impervious_pct": 73},
]

# Major Mumbai receiving drainage lines (lat, lng, base_water_elev_m) for HAND calculation
DRAINAGE_CHANNELS: list[tuple[str, list[tuple[float, float, float]]]] = [
    (
        "Mithi River",
        [
            (19.138, 72.896, 12.0),  # Vihar/Powai downstream
            (19.104, 72.886, 5.5),   # Saki Naka / Airport edge
            (19.076, 72.878, 2.0),   # Kurla Bail Bazar
            (19.062, 72.866, 1.2),   # BKC Mithi
            (19.046, 72.848, 0.7),   # Mahim Creek
        ],
    ),
    (
        "Oshiwara / Malad Creek",
        [
            (19.148, 72.852, 4.0),
            (19.158, 72.832, 1.5),
            (19.184, 72.826, 0.6),
        ],
    ),
    (
        "Poisar / Dahisar Rivers",
        [
            (19.208, 72.866, 6.0),
            (19.206, 72.838, 1.2),
            (19.250, 72.868, 4.5),
            (19.250, 72.842, 0.8),
        ],
    ),
    (
        "Arabian Sea West Coastline",
        [
            (18.906, 72.812, 0.5),
            (18.940, 72.820, 0.5),
            (18.983, 72.810, 0.5),
            (19.035, 72.835, 0.5),
            (19.085, 72.824, 0.5),
            (19.135, 72.818, 0.5),
        ],
    ),
    (
        "Thane Creek / Eastern Harbour",
        [
            (18.935, 72.848, 0.5),
            (19.005, 72.868, 0.5),
            (19.048, 72.936, 0.6),
            (19.115, 72.946, 0.6),
            (19.170, 72.968, 0.8),
        ],
    ),
]


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def match_bmc_ward(lat: float, lng: float) -> dict[str, Any]:
    return min(BMC_24_WARDS, key=lambda w: haversine_m(lat, lng, w["lat"], w["lng"]))


def compute_hand_and_drainage_distance(lat: float, lng: float, ground_elev_m: float) -> tuple[float, float]:
    """
    Compute transparent Height Above Nearest Drainage (HAND) proxy (m) and
    distance (m) to nearest major river/creek/coastal outfall segment.
    """
    best_dist = float("inf")
    nearest_drain_elev = 0.5
    for _name, pts in DRAINAGE_CHANNELS:
        for i in range(len(pts) - 1):
            a_lat, a_lng, a_el = pts[i]
            b_lat, b_lng, b_el = pts[i + 1]
            # Project onto segment in local degree space
            dx, dy = b_lng - a_lng, b_lat - a_lat
            seg_len2 = dx * dx + dy * dy
            t = 0.0 if seg_len2 <= 1e-12 else max(0.0, min(1.0, ((lng - a_lng) * dx + (lat - a_lat) * dy) / seg_len2))
            proj_lat = a_lat + t * dy
            proj_lng = a_lng + t * dx
            d = haversine_m(lat, lng, proj_lat, proj_lng)
            if d < best_dist:
                best_dist = d
                nearest_drain_elev = a_el + t * (b_el - a_el)
    hand_m = max(0.0, round(ground_elev_m - nearest_drain_elev, 2))
    return hand_m, round(best_dist, 1)


def fetch_dem_elevations_cached(coords: list[tuple[float, float]]) -> tuple[dict[str, float], str]:
    """
    Fetch Copernicus 90m DEM elevations from Open-Meteo Elevation API with local caching
    and retry/backoff. Keys are 'lat,lng' rounded to 5 decimals.
    """
    cache: dict[str, float] = {}
    if DEM_CACHE_PATH.exists():
        try:
            cache = json.loads(DEM_CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            cache = {}

    missing = []
    for lat, lng in coords:
        key = f"{lat:.5f},{lng:.5f}"
        if key not in cache:
            missing.append((lat, lng, key))

    status = "cached"
    if missing:
        status = "open-meteo-dem-live"
        batch_size = 85
        for i in range(0, len(missing), batch_size):
            batch = missing[i : i + batch_size]
            lats = ",".join(f"{b[0]:.5f}" for b in batch)
            lngs = ",".join(f"{b[1]:.5f}" for b in batch)
            url = f"https://api.open-meteo.com/v1/elevation?latitude={lats}&longitude={lngs}"
            fetched = None
            for attempt in range(4):
                try:
                    req = urllib.request.Request(url, headers={"User-Agent": "FloodGuard-Mumbai/2.0"})
                    with urllib.request.urlopen(req, timeout=12) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                        elevs = data.get("elevation", [])
                        if len(elevs) == len(batch):
                            fetched = [float(v) for v in elevs]
                            break
                except Exception:
                    time.sleep(0.8 * (attempt + 1))
            if fetched is None:
                status = "partial-fallback"
                break
            for (_, _, key), val in zip(batch, fetched):
                cache[key] = round(max(0.5, val), 2)
            DEM_CACHE_PATH.write_text(json.dumps(cache, indent=2), encoding="utf-8")
            time.sleep(0.35)

    return cache, status


def enrich_graph() -> None:
    if not GRAPH_PATH.exists():
        raise FileNotFoundError(f"Missing {GRAPH_PATH}")

    g = nx.read_graphml(GRAPH_PATH)
    hotspots_fc = json.loads(HOTSPOTS_PATH.read_text(encoding="utf-8")) if HOTSPOTS_PATH.exists() else {"features": []}
    hotspots = [f["properties"] for f in hotspots_fc.get("features", [])]

    # 1. Fetch/load Copernicus DEM for all graph nodes + hotspots
    node_ids = list(g.nodes())
    all_coords = [(float(g.nodes[n]["y"]), float(g.nodes[n]["x"])) for n in node_ids] + [
        (float(h["lat"]), float(h["lng"])) for h in hotspots
    ]
    dem_cache, dem_status = fetch_dem_elevations_cached(all_coords)

    # 2. Enrich nodes
    for nid in node_ids:
        nd = g.nodes[nid]
        lat, lng = float(nd["y"]), float(nd["x"])
        key = f"{lat:.5f},{lng:.5f}"
        dem_elev = dem_cache.get(key, float(nd.get("elevation_m", 4.0)))
        ward_info = match_bmc_ward(lat, lng)
        hand_m, dist_drain_m = compute_hand_and_drainage_distance(lat, lng, dem_elev)

        nd["elevation_m"] = round(dem_elev, 2)
        nd["hand_m"] = hand_m
        nd["dist_to_drainage_m"] = dist_drain_m
        nd["ward"] = ward_info["ward"]
        nd["is_coastal_ward"] = 1 if ward_info["is_coastal"] else 0
        nd["impervious_pct"] = int(ward_info["impervious_pct"])

    # 3. Enrich edges
    known_drainage_edges = 0
    for u, v, data in g.edges(data=True):
        u_n, v_n = g.nodes[u], g.nodes[v]
        mlat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mlng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        length_m = max(25.0, float(data.get("length_m", haversine_m(float(u_n["y"]), float(u_n["x"]), float(v_n["y"]), float(v_n["x"])))))
        is_elevated = int(data.get("is_elevated", 0)) == 1

        u_elev = float(u_n["elevation_m"])
        v_elev = float(v_n["elevation_m"])
        ground_elev = round((u_elev + v_elev) / 2.0, 2)
        slope_ratio = abs(u_elev - v_elev) / length_m
        slope_pct = round(min(25.0, max(0.05, slope_ratio * 100.0)), 2)

        ward_info = match_bmc_ward(mlat, mlng)
        hand_m, dist_drain_m = compute_hand_and_drainage_distance(mlat, mlng, ground_elev)

        # Drainage coverage is known ONLY near documented BMC pumping stations/outfalls (< 700m)
        min_hotspot_dist = min((haversine_m(mlat, mlng, float(h["lat"]), float(h["lng"])) for h in hotspots), default=99999.0)
        drainage_known = min_hotspot_dist <= 700.0
        if drainage_known:
            known_drainage_edges += 1

        # Transparent TWI derived from HAND & slope (instead of synthetic estimate)
        slope_rad = max(0.004, slope_pct / 100.0)
        raw_twi = math.log(max(50.0, 450.0 / max(hand_m + 0.5, 0.5)) / slope_rad)
        twi = round(min(13.5, max(3.0, raw_twi)), 2)

        # Slight imperviousness adjustment on dense primary corridors vs vegetated fringes
        hw = str(data.get("highway", "primary"))
        imp_pct = min(96, int(ward_info["impervious_pct"]) + (4 if hw in ("motorway", "trunk", "primary") else 0))

        data["elevation_m"] = round(ground_elev + (6.5 if is_elevated else 0.0), 2)
        data["ground_elevation_m"] = ground_elev
        data["slope"] = round(slope_ratio, 5)
        data["slope_pct"] = slope_pct
        data["hand_m"] = hand_m
        data["dist_to_drainage_m"] = dist_drain_m
        data["twi"] = twi
        data["ward"] = ward_info["ward"]
        data["is_coastal_ward"] = 1 if ward_info["is_coastal"] else 0
        data["impervious_pct"] = imp_pct
        data["drainage_data_known"] = 1 if drainage_known else 0

    nx.write_graphml(g, GRAPH_PATH)

    # 4. Enrich hotspots GeoJSON with DEM + HAND + ward imperviousness
    for feat in hotspots_fc.get("features", []):
        props = feat["properties"]
        hlat, hlng = float(props["lat"]), float(props["lng"])
        key = f"{hlat:.5f},{hlng:.5f}"
        dem_elev = dem_cache.get(key, float(props.get("elevation_m", 2.5)))
        ward_info = match_bmc_ward(hlat, hlng)
        hand_m, dist_drain_m = compute_hand_and_drainage_distance(hlat, hlng, dem_elev)
        props["dem_elevation_m"] = round(dem_elev, 2)
        props["hand_m"] = hand_m
        props["dist_to_drainage_m"] = dist_drain_m
        props["is_coastal_ward"] = bool(ward_info["is_coastal"])
        props["impervious_pct"] = int(ward_info["impervious_pct"])
        props["drainage_data_known"] = True

    HOTSPOTS_PATH.write_text(json.dumps(hotspots_fc, indent=2), encoding="utf-8")
    WARDS_PATH.write_text(json.dumps(BMC_24_WARDS, indent=2), encoding="utf-8")

    # 5. Write Geospatial Provenance Manifest
    now_iso = datetime.now(IST).isoformat()
    manifest = {
        "generatedAt": now_iso,
        "demFetchStatus": dem_status,
        "graphStats": {
            "nodes": g.number_of_nodes(),
            "edges": g.number_of_edges(),
            "knownDrainageEdges": known_drainage_edges,
            "uncertainDrainageEdges": g.number_of_edges() - known_drainage_edges,
        },
        "datasets": [
            {
                "name": "OpenStreetMap Road Backbone (Mumbai)",
                "source": "OpenStreetMap via OSMnx (maps.mail.ru mirror)",
                "licence": "ODbL 1.0",
                "coverage": "Greater Mumbai motorway, trunk, primary road network",
                "resolution": "Vector street segments (1,183 nodes, 1,968 directed edges)",
                "dataType": "observed",
                "limitations": "Excludes minor residential/tertiary lanes; route snapping distances apply.",
            },
            {
                "name": "Copernicus 90m DEM (via Open-Meteo Elevation API)",
                "source": "Copernicus DEM GLO-90 / Open-Meteo Elevation API",
                "licence": "Copernicus DEM Licence / CC BY 4.0",
                "coverage": "Greater Mumbai bounding box",
                "resolution": "~90m gridded DEM sampled per road node and hotspot",
                "retrievedAt": now_iso,
                "dataType": "observed",
                "limitations": "90m spacing smooths narrow rail underpasses (e.g. Milan/Andheri subways) and bridge decks.",
            },
            {
                "name": "HAND Proxy (Height Above Nearest Drainage)",
                "source": "Derived from Copernicus DEM + Mithi/Oshiwara/Poisar/Coastal channel polylines",
                "licence": "Derived (FloodGuard Mumbai)",
                "coverage": "Greater Mumbai",
                "resolution": "Segment midpoint relative to primary rivers/creeks/coastline",
                "dataType": "derived",
                "limitations": "Approximate channel lines; does not replace full 2D hydraulic flow accumulation.",
            },
            {
                "name": "BMC 24-Ward Boundaries & Urban Imperviousness Proxy",
                "source": "BMC 24-Ward Centroids + ESA WorldCover-informed urban density baseline",
                "licence": "Open Civic Metadata / CC BY 4.0 informed proxy",
                "coverage": "24 Greater Mumbai Wards",
                "resolution": "Ward-level assignment + road-corridor impervious adjustment",
                "dataType": "proxy",
                "limitations": "Ward-level proxy until local 10m ESA WorldCover GeoTIFF overlay is ingested.",
            },
            {
                "name": "Stormwater Drainage & Pumping Coverage",
                "source": "16 documented BMC chronic hotspot pumping stations",
                "licence": "Public civic references",
                "coverage": "Partial (hotspot basins only)",
                "resolution": "700m radius around documented pumping sumps",
                "dataType": "partial_observed",
                "limitations": "Micro-drain capacity, siltation, and unmapped local SWD lines are missing and flagged as uncertain.",
            },
        ],
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"[Enrich] DEM status={dem_status}; enriched {g.number_of_nodes()} nodes, {g.number_of_edges()} edges.")
    print(f"[Enrich] Known drainage edges: {known_drainage_edges}/{g.number_of_edges()} (rest flagged uncertain).")


if __name__ == "__main__":
    enrich_graph()
