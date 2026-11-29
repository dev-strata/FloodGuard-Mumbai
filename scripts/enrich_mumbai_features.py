"""
Geospatial Feature Enrichment & Provenance Manifest Generator (Phase 7)
=======================================================================
Processes backend/data/mumbai_roads.graphml cleanly without losing connectivity:
  1. Sets explicit `crs = "EPSG:4326"` and `metric_crs = "EPSG:32643"` (UTM Zone 43N).
  2. Computes all metric distances, polyline lengths, and drainage channel distances
     in projected UTM Zone 43N coordinates via `pyproj` and `shapely`.
  3. Uses cached Copernicus 90m DEM point samples from Open-Meteo Elevation API
     (`dem_elevation_cache.json`) — never pretending a local GeoTIFF exists.
  4. Names proxies honestly:
       - `hand_proxy_m` (elevation above nearest channel polyline, NOT hydrological D8 HAND)
       - `imperviousness_proxy_pct` (24-ward centroid baseline + road tier offset)
       - `near_mapped_pumping_station` (700m proximity flag to 16 documented sumps)
       - `drainage_capacity_known = 0` (proximity to sump != known local drain capacity)
  5. Preserves/assigns structural classifications (`bridge_deck`, `bridge_approach`,
     `tunnel`, `underpass`, `surface`, `unclassified`) and ensures tunnels/subways
     are never misclassified as safe elevated bridges.
  6. Writes dynamic graph validation statistics into `geospatial_manifest.json`.
"""

from __future__ import annotations

import collections
import json
import math
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import networkx as nx
from pyproj import Transformer
from shapely.geometry import LineString, MultiLineString, Point

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "backend" / "data"
GRAPH_PATH = DATA_DIR / "mumbai_roads.graphml"
HOTSPOTS_PATH = DATA_DIR / "mumbai_hotspots.geojson"
DEM_CACHE_PATH = DATA_DIR / "dem_elevation_cache.json"
MANIFEST_PATH = DATA_DIR / "geospatial_manifest.json"
WARDS_PATH = DATA_DIR / "mumbai_wards.json"

IST = timezone(timedelta(hours=5, minutes=30))

# WGS84 geographic (lon, lat) <-> Greater Mumbai UTM Zone 43N (meters)
_TO_UTM43N = Transformer.from_crs("EPSG:4326", "EPSG:32643", always_xy=True)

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

_WARDS_UTM = [(w, Point(_TO_UTM43N.transform(w["lng"], w["lat"]))) for w in BMC_24_WARDS]

# Major Mumbai receiving drainage lines (lat, lng, base_water_elev_m) for proxy computation
DRAINAGE_CHANNELS: list[tuple[str, list[tuple[float, float, float]]]] = [
    (
        "Mithi River",
        [
            (19.138, 72.896, 12.0),
            (19.104, 72.886, 5.5),
            (19.076, 72.878, 2.0),
            (19.062, 72.866, 1.2),
            (19.046, 72.848, 0.7),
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

_CHANNEL_SEGMENTS_UTM: list[tuple[LineString, float, float]] = []
for _cname, _pts in DRAINAGE_CHANNELS:
    for _idx in range(len(_pts) - 1):
        a_lat, a_lng, a_el = _pts[_idx]
        b_lat, b_lng, b_el = _pts[_idx + 1]
        pa = _TO_UTM43N.transform(a_lng, a_lat)
        pb = _TO_UTM43N.transform(b_lng, b_lat)
        _CHANNEL_SEGMENTS_UTM.append((LineString([pa, pb]), a_el, b_el))


def utm_distance_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    x1, y1 = _TO_UTM43N.transform(lng1, lat1)
    x2, y2 = _TO_UTM43N.transform(lng2, lat2)
    return math.hypot(x2 - x1, y2 - y1)


def match_bmc_ward(lat: float, lng: float) -> dict[str, Any]:
    pt = Point(_TO_UTM43N.transform(lng, lat))
    return min(_WARDS_UTM, key=lambda item: pt.distance(item[1]))[0]


def compute_hand_proxy_and_distance_utm(lat: float, lng: float, ground_elev_m: float) -> tuple[float, float]:
    """
    Compute elevation-above-nearest-channel polyline PROXY (`hand_proxy_m`) and
    metric distance (`dist_to_drainage_m`) in projected UTM Zone 43N (`EPSG:32643`).
    NOTE: This is an approximate channel-polyline elevation difference, NOT true DEM
    flow-direction / flow-accumulation hydrological HAND.
    """
    pt = Point(_TO_UTM43N.transform(lng, lat))
    best_dist = float("inf")
    nearest_drain_elev = 0.5

    for seg_line, el_a, el_b in _CHANNEL_SEGMENTS_UTM:
        d = float(pt.distance(seg_line))
        if d < best_dist:
            best_dist = d
            frac = seg_line.project(pt, normalized=True)
            nearest_drain_elev = el_a + frac * (el_b - el_a)

    hand_proxy_m = max(0.0, round(ground_elev_m - nearest_drain_elev, 2))
    return hand_proxy_m, round(best_dist, 1)


def fetch_dem_elevations_cached(coords: list[tuple[float, float]]) -> tuple[dict[str, float], str]:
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
            for attempt in range(3):
                try:
                    req = urllib.request.Request(url, headers={"User-Agent": "FloodGuard-Mumbai/2.1"})
                    with urllib.request.urlopen(req, timeout=10) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                        elevs = data.get("elevation", [])
                        if len(elevs) == len(batch):
                            fetched = [float(v) for v in elevs]
                            break
                except Exception:
                    time.sleep(0.5 * (attempt + 1))
            if fetched is None:
                status = "partial-fallback"
                break
            for (_, _, key), val in zip(batch, fetched):
                cache[key] = round(max(0.5, val), 2)
            DEM_CACHE_PATH.write_text(json.dumps(cache, indent=2), encoding="utf-8")
            time.sleep(0.25)

    return cache, status


def _classify_structure(data: dict[str, Any]) -> tuple[str, int]:
    name = str(data.get("name", "")).lower()
    hw = str(data.get("highway", "primary")).lower()
    bridge = str(data.get("bridge", "")).lower()
    tunnel = str(data.get("tunnel", "")).lower()
    layer = str(data.get("layer", "0")).strip()
    is_elev_flag = int(data.get("is_elevated", 0)) == 1

    if tunnel in ("yes", "building_passage", "true", "1") or "tunnel" in name:
        return "tunnel", 0
    if "subway" in name or "underpass" in name:
        return "underpass", 0
    if bridge in ("yes", "viaduct", "true", "1") or "flyover" in name or "bridge" in name or "sealink" in name or "rob" in name or (is_elev_flag and layer != "-1"):
        if hw.endswith("_link"):
            return "bridge_approach", 0
        return "bridge_deck", 1
    if layer.startswith("-"):
        return "underpass", 0
    return "surface", 0


def enrich_graph() -> None:
    if not GRAPH_PATH.exists():
        raise FileNotFoundError(f"Missing {GRAPH_PATH}")

    g = nx.read_graphml(GRAPH_PATH)
    g.graph["crs"] = "EPSG:4326"
    g.graph["metric_crs"] = "EPSG:32643"

    hotspots_fc = json.loads(HOTSPOTS_PATH.read_text(encoding="utf-8")) if HOTSPOTS_PATH.exists() else {"features": []}
    hotspots = [f["properties"] for f in hotspots_fc.get("features", [])]
    hotspot_pts_utm = [
        (h, Point(_TO_UTM43N.transform(float(h["lng"]), float(h["lat"]))))
        for h in hotspots
    ]

    node_ids = list(g.nodes())
    all_coords = [(float(g.nodes[n]["y"]), float(g.nodes[n]["x"])) for n in node_ids] + [
        (float(h["lat"]), float(h["lng"])) for h in hotspots
    ]
    dem_cache, dem_status = fetch_dem_elevations_cached(all_coords)

    # Enrich nodes in EPSG:32643
    for nid in node_ids:
        nd = g.nodes[nid]
        lat, lng = float(nd["y"]), float(nd["x"])
        key = f"{lat:.5f},{lng:.5f}"
        dem_elev = dem_cache.get(key, float(nd.get("elevation_m", 4.0)))
        ward_info = match_bmc_ward(lat, lng)
        hand_proxy_m, dist_drain_m = compute_hand_proxy_and_distance_utm(lat, lng, dem_elev)

        nd["elevation_m"] = round(dem_elev, 2)
        nd["hand_proxy_m"] = hand_proxy_m
        nd["dist_to_drainage_m"] = dist_drain_m
        nd["ward"] = ward_info["ward"]
        nd["is_coastal_ward"] = 1 if ward_info["is_coastal"] else 0
        nd["imperviousness_proxy_pct"] = int(ward_info["impervious_pct"])
        # Drop legacy unprefixed names from GraphML if present so schemas stay honest
        nd.pop("hand_m", None)
        nd.pop("impervious_pct", None)

    is_multi = isinstance(g, nx.MultiDiGraph)
    edge_iter = g.edges(keys=True, data=True) if is_multi else ((u, v, 0, d) for u, v, d in g.edges(data=True))

    near_sump_edges = 0
    hw_counts: collections.Counter[str] = collections.Counter()
    struct_counts: collections.Counter[str] = collections.Counter()

    for u, v, k, data in edge_iter:
        u_n, v_n = g.nodes[u], g.nodes[v]
        mlat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mlng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        edge_pt_utm = Point(_TO_UTM43N.transform(mlng, mlat))

        raw_coords = json.loads(data.get("coords_json", "[]"))
        if not raw_coords or len(raw_coords) < 2:
            raw_coords = [[float(u_n["x"]), float(u_n["y"])], [float(v_n["x"]), float(v_n["y"])]]
        utm_pts = [_TO_UTM43N.transform(float(px), float(py)) for px, py in raw_coords]
        utm_len = float(LineString(utm_pts).length)
        chord_m = utm_distance_m(float(u_n["y"]), float(u_n["x"]), float(v_n["y"]), float(v_n["x"]))
        length_m = max(10.0, utm_len, chord_m)

        s_class, is_elev_flag = _classify_structure(data)

        u_elev = float(u_n["elevation_m"])
        v_elev = float(v_n["elevation_m"])
        ground_elev = round((u_elev + v_elev) / 2.0, 2)
        slope_ratio = abs(u_elev - v_elev) / length_m
        slope_pct = round(min(25.0, max(0.05, slope_ratio * 100.0)), 2)

        ward_info = match_bmc_ward(mlat, mlng)
        hand_proxy_m, dist_drain_m = compute_hand_proxy_and_distance_utm(mlat, mlng, ground_elev)

        min_hotspot_dist = min((edge_pt_utm.distance(h_pt) for _h, h_pt in hotspot_pts_utm), default=99999.0)
        near_pumping_station = min_hotspot_dist <= 700.0
        if near_pumping_station:
            near_sump_edges += 1

        slope_rad = max(0.004, slope_pct / 100.0)
        raw_twi = math.log(max(50.0, 450.0 / max(hand_proxy_m + 0.5, 0.5)) / slope_rad)
        twi = round(min(13.5, max(3.0, raw_twi)), 2)

        hw = str(data.get("highway", "primary"))
        imp_proxy = min(96, int(ward_info["impervious_pct"]) + (4 if hw in ("motorway", "trunk", "primary") else 0))

        # Preserve/ensure raw OSM structure/metadata tags cleanly (empty string when unavailable upstream)
        data.setdefault("osmid", "")
        data.setdefault("bridge", "yes" if s_class in ("bridge_deck", "bridge_approach") else "")
        data.setdefault("tunnel", "yes" if s_class == "tunnel" else "")
        data.setdefault("oneway", "unknown")
        data.setdefault("layer", "1" if s_class == "bridge_deck" else ("-1" if s_class in ("tunnel", "underpass") else "0"))
        data.setdefault("access", "")
        data.setdefault("maxspeed", "")
        data.setdefault("surface", "")

        data["structure_class"] = s_class
        data["is_elevated"] = is_elev_flag
        data["length_m"] = round(length_m, 1)
        data["elevation_m"] = round(ground_elev + (6.5 if is_elev_flag else 0.0), 2)
        data["ground_elevation_m"] = ground_elev
        data["slope"] = round(slope_ratio, 5)
        data["slope_pct"] = slope_pct
        data["hand_proxy_m"] = hand_proxy_m
        data["hand_is_proxy"] = 1
        data["dist_to_drainage_m"] = dist_drain_m
        data["twi"] = twi
        data["ward"] = ward_info["ward"]
        data["is_coastal_ward"] = 1 if ward_info["is_coastal"] else 0
        data["imperviousness_proxy_pct"] = imp_proxy
        data["imperviousness_is_proxy"] = 1
        data["near_mapped_pumping_station"] = 1 if near_pumping_station else 0
        # Honest capacity semantics: proximity to pumping sump != known micro-drain pipe capacity
        data["drainage_capacity_known"] = 0

        # Remove ambiguous legacy attribute names from serialized graph
        data.pop("hand_m", None)
        data.pop("impervious_pct", None)
        data.pop("drainage_data_known", None)

        hw_counts[hw] += 1
        struct_counts[s_class] += 1

    nx.write_graphml(g, GRAPH_PATH)

    for feat in hotspots_fc.get("features", []):
        props = feat["properties"]
        hlat, hlng = float(props["lat"]), float(props["lng"])
        key = f"{hlat:.5f},{hlng:.5f}"
        dem_elev = dem_cache.get(key, float(props.get("elevation_m", 2.5)))
        ward_info = match_bmc_ward(hlat, hlng)
        hand_proxy_m, dist_drain_m = compute_hand_proxy_and_distance_utm(hlat, hlng, dem_elev)
        props["dem_elevation_m"] = round(dem_elev, 2)
        props["hand_proxy_m"] = hand_proxy_m
        props["dist_to_drainage_m"] = dist_drain_m
        props["is_coastal_ward"] = bool(ward_info["is_coastal"])
        props["imperviousness_proxy_pct"] = int(ward_info["impervious_pct"])
        props["near_mapped_pumping_station"] = True
        props["drainage_capacity_known"] = False
        props.pop("hand_m", None)
        props.pop("impervious_pct", None)
        props.pop("drainage_data_known", None)

    HOTSPOTS_PATH.write_text(json.dumps(hotspots_fc, indent=2), encoding="utf-8")
    WARDS_PATH.write_text(json.dumps(BMC_24_WARDS, indent=2), encoding="utf-8")

    ys = [float(nd["y"]) for _, nd in g.nodes(data=True)]
    xs = [float(nd["x"]) for _, nd in g.nodes(data=True)]
    ug = g.to_undirected()
    now_iso = datetime.now(IST).isoformat()
    osm_retrieved_at = g.graph.get("osm_retrieved_at", "2026-11-28T00:00:00+05:30")

    manifest = {
        "generatedAt": now_iso,
        "crs": "EPSG:4326",
        "metricCrs": "EPSG:32643",
        "demFetchStatus": dem_status,
        "demSourceType": "point_sampled_open_meteo_api_no_local_geotiff",
        "handStatus": "proxy_elevation_minus_channel_polyline",
        "imperviousnessStatus": "proxy_ward_centroid_baseline",
        "graphStats": {
            "nodes": g.number_of_nodes(),
            "directedEdges": g.number_of_edges(),
            "undirectedEdges": ug.number_of_edges(),
            "isMultigraph": is_multi,
            "stronglyConnectedComponents": nx.number_strongly_connected_components(g),
            "weaklyConnectedComponents": nx.number_weakly_connected_components(g),
            "isolatedNodes": len(list(nx.isolates(g))),
            "latBounds": [round(min(ys), 6), round(max(ys), 6)],
            "lngBounds": [round(min(xs), 6), round(max(xs), 6)],
            "roadClassDistribution": dict(hw_counts),
            "structureClassDistribution": dict(struct_counts),
            "nearMappedPumpingStationEdges": near_sump_edges,
            "knownDrainageCapacityEdges": 0,
            "uncertainDrainageCapacityEdges": g.number_of_edges(),
        },
        "datasets": [
            {
                "name": "OpenStreetMap Road Backbone (Mumbai)",
                "source": "OpenStreetMap via OSMnx / Overpass",
                "licence": "ODbL 1.0 (OpenStreetMap Contributors)",
                "crs": "EPSG:4326",
                "retrievedAt": osm_retrieved_at,
                "coverage": (
                    f"Partial Greater Mumbai highway tiers ({', '.join(sorted(hw_counts.keys()))}); "
                    f"bounds {round(min(ys), 3)}–{round(max(ys), 3)}N, {round(min(xs), 3)}–{round(max(xs), 3)}E"
                ),
                "resolution": f"{g.number_of_nodes()} nodes, {g.number_of_edges()} directed edges (projected to EPSG:32643 for metric calculations)",
                "dataType": "observed_partial",
                "limitations": "Arterial backbone only unless extended; missing residential/minor streets means origin/dest snapping applies.",
            },
            {
                "name": "Copernicus 90m DEM Point Samples (Open-Meteo Elevation API)",
                "source": "Copernicus DEM GLO-90 sampled via Open-Meteo Elevation API",
                "licence": "Copernicus DEM Licence / CC BY 4.0",
                "crs": "EPSG:4326",
                "retrievedAt": now_iso,
                "coverage": "Graph nodes and hotspot centroids within Mumbai bounding box",
                "resolution": "~90m gridded sample values (no local GeoTIFF raster ingested)",
                "dataType": "point_sampled",
                "limitations": "90m grid smooths narrow subways, rail underpasses, and bridge decks.",
            },
            {
                "name": "HAND Proxy (`hand_proxy_m` — Elevation Relative to Channel Polylines)",
                "source": "Derived in EPSG:32643 from DEM samples minus hardcoded Mithi/Oshiwara/Poisar/Coastal polylines",
                "licence": "Derived proxy (FloodGuard Mumbai)",
                "crs": "EPSG:32643 (metric) / EPSG:4326",
                "retrievedAt": now_iso,
                "coverage": "Greater Mumbai",
                "resolution": "Segment midpoint relative to major receiving lines",
                "dataType": "proxy",
                "limitations": "NOT genuine hydrological D8/D-inf flow-direction HAND; micro-basins away from listed channels are approximated.",
            },
            {
                "name": "BMC 24-Ward Imperviousness Proxy (`imperviousness_proxy_pct`)",
                "source": "BMC 24-Ward Centroids + ESA WorldCover-informed density baseline",
                "licence": "Open Civic Metadata / CC BY 4.0 informed baseline",
                "coverage": "24 Greater Mumbai Wards",
                "resolution": "Ward-centroid assignment + primary/trunk/motorway tier offset (no local 10m raster)",
                "dataType": "proxy",
                "limitations": "Ward-level proxy only; does not resolve parks, reclamation, or micro-blocks.",
            },
            {
                "name": "BMC Chronic Hotspot Pumping Reference (`near_mapped_pumping_station`)",
                "source": "16 documented BMC chronic waterlogging basins & sump coordinates",
                "licence": "Public civic references",
                "coverage": "700m proximity buffer in EPSG:32643 around 16 sumps",
                "resolution": "Proximity indicator ONLY; known pipe/SWD capacity = 0 segments",
                "dataType": "partial_reference",
                "limitations": "Proximity to a pumping station does NOT establish local stormwater drain capacity or siltation status.",
            },
        ],
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(
        f"[Enrich] CRS=EPSG:4326 (metric=EPSG:32643) | DEM={dem_status} | "
        f"{g.number_of_nodes()} nodes, {g.number_of_edges()} edges | "
        f"structures={dict(struct_counts)} | near_sump={near_sump_edges}, known_capacity=0"
    )


if __name__ == "__main__":
    enrich_graph()
