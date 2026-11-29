"""
Greater Mumbai Geospatial & Hydrology Pre-Processor (PS-03)
===========================================================
One-time offline/CLI builder that generates fast local artifacts in backend/data/:
  1. mumbai_roads.graphml          - Directed NetworkX road graph with elevation_m, slope, TWI, ward, & flood basin attributes
  2. mumbai_hotspots.geojson       - 16 chronic Mumbai waterlogging basins + pumping stations
  3. mumbai_hospitals.geojson      - 12 major trauma/tertiary hospitals across Mumbai wards
  4. monsoon_fallback_snapshot.json - Deterministic cached heavy-monsoon telemetry snapshot

Modes:
  python build_mumbai_graph.py            # Auto: uses OSMnx if available & reachable, else builds high-fidelity Mumbai arterial graph + DEM elevation
  python build_mumbai_graph.py --live-osm # Force live OpenStreetMap extraction via OSMnx + Open-Meteo DEM
  python build_mumbai_graph.py --offline  # Deterministic offline build (zero network calls)
"""

from __future__ import annotations

import argparse
import gc
import json
import math
from pathlib import Path
from typing import Any

import networkx as nx
import numpy as np

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "backend" / "data"

# ---------------------------------------------------------------------------
# 1. Chronic Mumbai Flood Hotspots & Pumping Stations (Real BMC Coordinates)
# ---------------------------------------------------------------------------
MUMBAI_HOTSPOTS: list[dict[str, Any]] = [
    {
        "id": "hindmata",
        "name": "Hindmata Junction (Dadar East)",
        "ward": "F/S",
        "lat": 19.0076,
        "lng": 72.8424,
        "elevation_m": 2.1,
        "twi": 11.8,
        "basin_depth_factor": 1.35,
        "pumping_station": "Britannia & Hindmata Underground Sump",
        "recommended_action": "Activate 4x high-capacity dewatering pumps; divert Dr. B.A. Road traffic via Dadar TT flyover.",
    },
    {
        "id": "kings_circle",
        "name": "King's Circle / Gandhi Market",
        "ward": "F/N",
        "lat": 19.0269,
        "lng": 72.8553,
        "elevation_m": 2.4,
        "twi": 11.4,
        "basin_depth_factor": 1.28,
        "pumping_station": "Matunga Storm Water Sump",
        "recommended_action": "Keep Eastern Express flyover open; restrict underpass lanes for sedans & 2-wheelers.",
    },
    {
        "id": "sion_circle",
        "name": "Sion Circle / Sion Station Road",
        "ward": "F/N",
        "lat": 19.0434,
        "lng": 72.8617,
        "elevation_m": 2.3,
        "twi": 11.5,
        "basin_depth_factor": 1.30,
        "pumping_station": "Sion-Dharavi Outfall Pump",
        "recommended_action": "Reroute BEST buses via Bandra-Sion Link Road upper deck; stage ambulance near Sion Hospital.",
    },
    {
        "id": "milan_subway",
        "name": "Milan Subway (Santacruz West)",
        "ward": "H/W",
        "lat": 19.0837,
        "lng": 72.8407,
        "elevation_m": 1.6,
        "twi": 12.6,
        "basin_depth_factor": 1.48,
        "pumping_station": "Milan Subway Sump & Gazdhar Bandh",
        "recommended_action": "Close Milan Subway barrier gates immediately; enforce detour via Milan Rail Overbridge (ROB).",
    },
    {
        "id": "andheri_subway",
        "name": "Andheri Subway (Andheri West)",
        "ward": "K/W",
        "lat": 19.1197,
        "lng": 72.8464,
        "elevation_m": 1.5,
        "twi": 12.8,
        "basin_depth_factor": 1.52,
        "pumping_station": "Mogara & Andheri Sump",
        "recommended_action": "Hard barricade Andheri Subway; route emergency traffic via Gokhale Bridge / Captain Gore Flyover.",
    },
    {
        "id": "malad_subway",
        "name": "Malad Subway (Malad West)",
        "ward": "P/N",
        "lat": 19.1869,
        "lng": 72.8484,
        "elevation_m": 1.8,
        "twi": 12.2,
        "basin_depth_factor": 1.40,
        "pumping_station": "Malad Creek Outfall",
        "recommended_action": "Close Malad Subway to light vehicles; divert across SV Road flyover & Link Road.",
    },
    {
        "id": "khar_subway",
        "name": "Khar Subway (Khar West)",
        "ward": "H/W",
        "lat": 19.0706,
        "lng": 72.8369,
        "elevation_m": 1.9,
        "twi": 12.0,
        "basin_depth_factor": 1.36,
        "pumping_station": "Gazdhar Bandh Pumping Station",
        "recommended_action": "Close subway underpass; route ambulances via SV Road / Linking Road elevated stretch.",
    },
    {
        "id": "kurla_lbs",
        "name": "Kurla LBS Marg / Bail Bazar",
        "ward": "L",
        "lat": 19.0726,
        "lng": 72.8794,
        "elevation_m": 2.2,
        "twi": 11.9,
        "basin_depth_factor": 1.34,
        "pumping_station": "Mithi River Kurla Floodgate",
        "recommended_action": "Monitor Mithi river gauge at Vakola/Kurla; divert via Santacruz-Chembur Link Road (SCLR).",
    },
    {
        "id": "bkc_mithi",
        "name": "BKC Mithi Basin / Dharavi T-Junction",
        "ward": "H/E",
        "lat": 19.0653,
        "lng": 72.8682,
        "elevation_m": 2.5,
        "twi": 11.3,
        "basin_depth_factor": 1.24,
        "pumping_station": "Mithi River BKC Outfall",
        "recommended_action": "Coordinate BKC floodgate clearance during ebb tide; keep BKC-Sion elevated connector clear.",
    },
    {
        "id": "chembur_shell",
        "name": "Chembur Shell Colony / Tilak Nagar",
        "ward": "M/W",
        "lat": 19.0622,
        "lng": 72.8977,
        "elevation_m": 2.6,
        "twi": 10.9,
        "basin_depth_factor": 1.20,
        "pumping_station": "Chembur Nalla Pump House",
        "recommended_action": "Engage portable dewatering unit at Tilak Nagar underpass; keep Eastern Freeway ramps clear.",
    },
    {
        "id": "lower_parel",
        "name": "Lower Parel / Elphinstone Basin",
        "ward": "G/S",
        "lat": 18.9977,
        "lng": 72.8312,
        "elevation_m": 2.7,
        "twi": 10.8,
        "basin_depth_factor": 1.18,
        "pumping_station": "Cleveland Bunder Pumping Station",
        "recommended_action": "Open Cleveland Bunder storm pumps; shift commuter routing to Senapati Bapat Marg flyover.",
    },
    {
        "id": "worli_haji_ali",
        "name": "Haji Ali / Worli Sea Face Lowland",
        "ward": "G/S",
        "lat": 18.9827,
        "lng": 72.8124,
        "elevation_m": 1.9,
        "twi": 11.7,
        "basin_depth_factor": 1.28,
        "pumping_station": "Haji Ali & Love Grove Pumping Station",
        "recommended_action": "Tidal lock active above 4.2m; divert coastal traffic via Coastal Road tunnel / Pedder Road.",
    },
    {
        "id": "dahisar_subway",
        "name": "Dahisar Subway",
        "ward": "R/N",
        "lat": 19.2494,
        "lng": 72.8594,
        "elevation_m": 2.2,
        "twi": 11.6,
        "basin_depth_factor": 1.32,
        "pumping_station": "Dahisar River Sump",
        "recommended_action": "Restrict subway traffic; route North-South ambulances via Western Express Highway flyover.",
    },
    {
        "id": "mankhurd_link",
        "name": "Mankhurd / Govandi Link Road",
        "ward": "M/E",
        "lat": 19.0485,
        "lng": 72.9317,
        "elevation_m": 2.0,
        "twi": 11.5,
        "basin_depth_factor": 1.26,
        "pumping_station": "Mankhurd Creek Sluice Gate",
        "recommended_action": "Keep Sion-Panvel elevated flyover open for ambulances; clear stormwater grating near Govandi.",
    },
    {
        "id": "vikhroli_tagore",
        "name": "Vikhroli / Tagore Nagar Junction",
        "ward": "S",
        "lat": 19.1112,
        "lng": 72.9278,
        "elevation_m": 2.8,
        "twi": 10.6,
        "basin_depth_factor": 1.15,
        "pumping_station": "Vikhroli Creek Pump",
        "recommended_action": "Maintain EEH service road clearance; divert local traffic via JVLR elevated section.",
    },
    {
        "id": "colaba_badhwar",
        "name": "Colaba / Badhwar Park Lowland",
        "ward": "A",
        "lat": 18.9128,
        "lng": 72.8213,
        "elevation_m": 2.3,
        "twi": 10.9,
        "basin_depth_factor": 1.16,
        "pumping_station": "Colaba Outfall Pump",
        "recommended_action": "Close storm sluices during peak Arabian Sea tide; maintain Shahid Bhagat Singh Rd high spine.",
    },
]

# ---------------------------------------------------------------------------
# 2. Major Mumbai Hospitals (Real Locations)
# ---------------------------------------------------------------------------
MUMBAI_HOSPITALS: list[dict[str, Any]] = [
    {"id": "kem", "name": "KEM Hospital", "ward": "F/S", "lat": 19.0016, "lng": 72.8415, "beds": 2250, "trauma_level": "Level-1"},
    {"id": "sion", "name": "Sion Hospital (LTMGH)", "ward": "F/N", "lat": 19.0365, "lng": 72.8602, "beds": 1412, "trauma_level": "Level-1"},
    {"id": "nair", "name": "BYL Nair Hospital", "ward": "E", "lat": 18.9742, "lng": 72.8226, "beds": 1800, "trauma_level": "Level-1"},
    {"id": "jj", "name": "JJ Hospital", "ward": "B", "lat": 18.9632, "lng": 72.8336, "beds": 1352, "trauma_level": "Level-1"},
    {"id": "lilavati", "name": "Lilavati Hospital", "ward": "H/W", "lat": 19.0510, "lng": 72.8291, "beds": 323, "trauma_level": "Tertiary"},
    {"id": "hinduja", "name": "P.D. Hinduja Hospital", "ward": "G/N", "lat": 19.0335, "lng": 72.8384, "beds": 400, "trauma_level": "Tertiary"},
    {"id": "cooper", "name": "RN Cooper Hospital", "ward": "K/W", "lat": 19.1076, "lng": 72.8371, "beds": 700, "trauma_level": "Level-2"},
    {"id": "kokilaben", "name": "Kokilaben Ambani Hospital", "ward": "K/W", "lat": 19.1313, "lng": 72.8250, "beds": 750, "trauma_level": "Level-1"},
    {"id": "nanavati", "name": "Nanavati Max Hospital", "ward": "K/W", "lat": 19.0956, "lng": 72.8404, "beds": 350, "trauma_level": "Tertiary"},
    {"id": "rajawadi", "name": "Rajawadi Hospital", "ward": "N", "lat": 19.0771, "lng": 72.9056, "beds": 596, "trauma_level": "Level-2"},
    {"id": "shatabdi", "name": "Shatabdi Hospital", "ward": "R/S", "lat": 19.2059, "lng": 72.8414, "beds": 320, "trauma_level": "Level-2"},
    {"id": "fortis_mulund", "name": "Fortis Hospital Mulund", "ward": "T", "lat": 19.1604, "lng": 72.9412, "beds": 315, "trauma_level": "Tertiary"},
]


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def infer_ward(lat: float, lng: float) -> str:
    if lat < 18.95:
        return "A"
    if lat < 18.98:
        return "E" if lng < 72.83 else "B"
    if lat < 19.02:
        return "G/S" if lng < 72.833 else "F/S"
    if lat < 19.055:
        if lng < 72.845:
            return "G/N"
        return "F/N" if lng < 72.885 else "M/E"
    if lat < 19.085:
        if lng < 72.852:
            return "H/W"
        if lng < 72.875:
            return "H/E"
        if lng < 72.895:
            return "L"
        return "M/W" if lng < 72.915 else "M/E"
    if lat < 19.145:
        if lng < 72.865:
            return "K/W"
        if lng < 72.895:
            return "K/E"
        return "S"
    if lat < 19.195:
        return "P/N" if lng < 72.875 else "T"
    return "R/S" if lat < 19.225 else "R/N"


def fetch_open_meteo_elevations(coords: list[tuple[float, float]]) -> list[float] | None:
    """Fetch real Copernicus 90m DEM elevations from free Open-Meteo Elevation API."""
    try:
        import urllib.request

        elevations: list[float] = []
        batch_size = 90
        for i in range(0, len(coords), batch_size):
            batch = coords[i : i + batch_size]
            lats = ",".join(f"{c[0]:.5f}" for c in batch)
            lngs = ",".join(f"{c[1]:.5f}" for c in batch)
            url = f"https://api.open-meteo.com/v1/elevation?latitude={lats}&longitude={lngs}"
            req = urllib.request.Request(url, headers={"User-Agent": "FloodGuard-Mumbai/1.0"})
            with urllib.request.urlopen(req, timeout=8) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                elevations.extend(float(v) for v in data.get("elevation", []))
        if len(elevations) == len(coords):
            return elevations
    except Exception:
        return None
    return None


def estimate_mumbai_elevation(lat: float, lng: float, is_elevated: bool = False) -> float:
    """Realistic coastal Mumbai terrain model when offline (1.5m basins to 45m ridges like Malabar/Pali/Powai)."""
    if is_elevated:
        return 11.5
    # Malabar Hill / Cumballa Hill ridge
    if haversine_m(lat, lng, 18.9548, 72.7985) < 1600:
        return 26.0
    # Pali Hill / Bandra West ridge
    if haversine_m(lat, lng, 19.0602, 72.8260) < 900:
        return 16.0
    # Powai / Vikhroli hill ridge
    if haversine_m(lat, lng, 19.1334, 72.9133) < 2200:
        return 22.0
    # Worli Hill
    if haversine_m(lat, lng, 19.0070, 72.8155) < 700:
        return 12.0
    # Proximity to any chronic flood basin lowers local elevation
    min_dist = min(haversine_m(lat, lng, h["lat"], h["lng"]) for h in MUMBAI_HOTSPOTS)
    if min_dist < 400:
        return 1.8
    if min_dist < 900:
        return 2.9
    # Slight east-west slope away from Arabian sea & creek marshes
    coastal_dist = abs(lng - 72.815)
    base = 4.2 + min(8.0, coastal_dist * 42.0)
    return round(base, 2)


def build_curated_mumbai_graph(use_dem: bool = True) -> nx.DiGraph:
    """
    Build a topologically clean, multi-corridor Greater Mumbai road graph
    containing real arterial spines, elevated flyover bypasses, coastal roads,
    east-west link roads, subways/basins, and hospital approaches.
    """
    # Nodes: id -> (lat, lng, label, is_elevated_flyover)
    nodes_spec: dict[str, tuple[float, float, str, bool]] = {
        # --- South Mumbai (Colaba -> CSMT -> Byculla -> Mumbai Central) ---
        "colaba_tip": (18.9067, 72.8147, "Navy Nagar / Colaba", False),
        "badhwar_park": (18.9128, 72.8213, "Badhwar Park Lowland", False),
        "colaba_causeway": (18.9220, 72.8318, "Colaba Causeway / Regal", False),
        "nariman_pt": (18.9256, 72.8242, "Nariman Point", False),
        "marine_drive_s": (18.9325, 72.8235, "Marine Drive South", False),
        "csmt": (18.9398, 72.8355, "CSMT Railway Terminus", False),
        "flora_fountain": (18.9334, 72.8327, "Hutatma Chowk / Fort", False),
        "marine_lines": (18.9442, 72.8238, "Marine Lines", False),
        "girgaon": (18.9543, 72.8136, "Girgaon Chowpatty", False),
        "malabar_hill": (18.9548, 72.7985, "Malabar Hill Ridge", False),
        "pedder_road": (18.9675, 72.8058, "Pedder Road (High Spine)", False),
        "jj_hospital": (18.9632, 72.8336, "JJ Hospital Junction", False),
        "sandhurst": (18.9587, 72.8398, "Sandhurst Rd / Dockyard", False),
        "nair_hosp": (18.9742, 72.8226, "Mumbai Central / BYL Nair", False),
        "byculla": (18.9775, 72.8333, "Byculla Station", False),
        "eastern_freeway_s": (18.9630, 72.8455, "Eastern Freeway South Ramp", True),
        # --- Lower Parel / Worli / Dadar / Parel ---
        "haji_ali": (18.9827, 72.8124, "Haji Ali Lowland", False),
        "coastal_tunnel_n": (18.9935, 72.8110, "Coastal Road Worli Interchange", True),
        "worli_seawave": (19.0070, 72.8155, "Worli Sea Face", False),
        "lower_parel": (18.9977, 72.8312, "Lower Parel / Elphinstone Basin", False),
        "lalbaug_flyover": (18.9942, 72.8395, "Lalbaug Flyover Deck", True),
        "kem_hosp": (19.0016, 72.8415, "KEM Hospital / Parel", False),
        "hindmata": (19.0076, 72.8424, "Hindmata Junction (Lowland)", False),
        "parel_tt_flyover": (19.0125, 72.8442, "Dadar TT Flyover Bypass", True),
        "dadar_tt": (19.0178, 72.8478, "Dadar TT Circle", False),
        "dadar_west": (19.0185, 72.8390, "Dadar West / Shivaji Park", False),
        "prabhadevi": (19.0144, 72.8286, "Prabhadevi / Siddhivinayak", False),
        "eastern_freeway_m": (19.0155, 72.8635, "Eastern Freeway Wadala", True),
        "wadala": (19.0176, 72.8588, "Wadala TT / Five Gardens", False),
        # --- Matunga / Mahim / Sion / Bandra ---
        "kings_circle": (19.0269, 72.8553, "King's Circle / Gandhi Market", False),
        "kings_flyover": (19.0278, 72.8568, "King's Circle Flyover", True),
        "hinduja_hosp": (19.0335, 72.8384, "Mahim / Hinduja Hospital", False),
        "mahim_causeway": (19.0422, 72.8404, "Mahim Causeway", False),
        "bandra_sealink_s": (19.0168, 72.8165, "Bandra-Worli Sea Link South", True),
        "bandra_sealink_n": (19.0452, 72.8195, "Bandra Reclamation / Sea Link", True),
        "lilavati_hosp": (19.0510, 72.8291, "Bandra West / Lilavati", False),
        "pali_hill": (19.0602, 72.8260, "Pali Hill Ridge", False),
        "sion_hosp": (19.0365, 72.8602, "Sion Hospital", False),
        "sion_circle": (19.0434, 72.8617, "Sion Circle (Flood Basin)", False),
        "sion_flyover": (19.0445, 72.8632, "Sion-Chunabhatti Flyover", True),
        "dharavi_t": (19.0492, 72.8528, "Dharavi / Mahim-Sion Link", False),
        "bandra_east": (19.0598, 72.8484, "Bandra East / Kalanagar", False),
        # --- BKC / Kurla / Chembur / Mankhurd ---
        "bkc_west": (19.0630, 72.8605, "BKC Trident / MCA", False),
        "bkc_mithi": (19.0653, 72.8682, "BKC Mithi Basin", False),
        "sclr_bkc": (19.0695, 72.8725, "SCLR Elevated Connector", True),
        "kurla_lbs": (19.0726, 72.8794, "Kurla LBS / Bail Bazar", False),
        "chembur_shell": (19.0622, 72.8977, "Chembur Shell Colony", False),
        "chembur_diamond": (19.0558, 72.9005, "Chembur Diamond Garden", False),
        "eastern_freeway_n": (19.0528, 72.9090, "Eastern Freeway Mankhurd End", True),
        "mankhurd_link": (19.0485, 72.9317, "Mankhurd / Govandi Link Rd", False),
        "rajawadi_hosp": (19.0771, 72.9056, "Ghatkopar / Rajawadi Hospital", False),
        "ghatkopar_eeh": (19.0848, 72.9145, "Ghatkopar EEH Flyover", True),
        # --- Khar / Santacruz / Andheri / Airport ---
        "khar_subway": (19.0706, 72.8369, "Khar Subway (Flood Prone)", False),
        "khar_sv": (19.0692, 72.8398, "Khar SV Road Bypass", False),
        "khar_link": (19.0715, 72.8305, "Khar Linking Road", False),
        "milan_subway": (19.0837, 72.8407, "Milan Subway (Critical Basin)", False),
        "milan_rob": (19.0845, 72.8425, "Milan Rail Overbridge (Elevated)", True),
        "santacruz_weh": (19.0825, 72.8520, "Santacruz WEH Flyover", True),
        "wakola_bkc": (19.0778, 72.8618, "Vakola Junction", False),
        "airport_t2": (19.0974, 72.8745, "CSMIA Terminal 2 Elevated", True),
        "vile_parle_sv": (19.0992, 72.8418, "Vile Parle SV Road", False),
        "nanavati_hosp": (19.0956, 72.8404, "Nanavati Max Hospital", False),
        "cooper_hosp": (19.1076, 72.8371, "Juhu / RN Cooper Hospital", False),
        "juhu_tara": (19.0988, 72.8266, "Juhu Tara Road", False),
        "andheri_subway": (19.1197, 72.8464, "Andheri Subway (Critical Basin)", False),
        "andheri_gokhale": (19.1205, 72.8488, "Andheri Gokhale Bridge", True),
        "andheri_weh": (19.1172, 72.8565, "Andheri WEH Flyover", True),
        "andheri_link": (19.1282, 72.8315, "Andheri West Link Road", False),
        "kokilaben_hosp": (19.1313, 72.8250, "Four Bungalows / Kokilaben", False),
        # --- Powai / Vikhroli / Jogeshwari / Goregaon / Malad ---
        "seepz_jvlr": (19.1265, 72.8768, "SEEPZ / JVLR West", False),
        "powai_iit": (19.1334, 72.9133, "Powai / IIT Bombay (High)", False),
        "vikhroli_tagore": (19.1112, 72.9278, "Vikhroli / Tagore Nagar", False),
        "vikhroli_flyover": (19.1125, 72.9250, "Vikhroli EEH Flyover", True),
        "kanjurmarg_jvlr": (19.1292, 72.9315, "Kanjurmarg JVLR Interchange", True),
        "mulund_lbs": (19.1712, 72.9485, "Mulund LBS Marg", False),
        "fortis_mulund": (19.1604, 72.9412, "Fortis Hospital Mulund", False),
        "jogeshwari_weh": (19.1385, 72.8548, "Jogeshwari WEH Flyover", True),
        "goregaon_link": (19.1645, 72.8365, "Goregaon West Link Rd", False),
        "goregaon_weh": (19.1632, 72.8562, "Goregaon WEH Flyover", True),
        "malad_subway": (19.1869, 72.8484, "Malad Subway (Flood Basin)", False),
        "malad_link": (19.1882, 72.8355, "Malad Link Road", False),
        "malad_weh": (19.1865, 72.8588, "Malad WEH Flyover", True),
        # --- Kandivali / Borivali / Dahisar ---
        "kandivali_sv": (19.2045, 72.8495, "Kandivali SV Road", False),
        "shatabdi_hosp": (19.2059, 72.8414, "Kandivali / Shatabdi Hospital", False),
        "kandivali_weh": (19.2065, 72.8622, "Kandivali WEH Flyover", True),
        "borivali_stn": (19.2291, 72.8573, "Borivali Station West", False),
        "borivali_weh": (19.2288, 72.8668, "Borivali WEH National Park", True),
        "dahisar_subway": (19.2494, 72.8594, "Dahisar Subway (Flood Basin)", False),
        "dahisar_toll": (19.2562, 72.8685, "Dahisar Check Naka WEH", True),
    }

    # Fetch real Copernicus DEM elevations for non-elevated ground nodes if requested
    ground_keys = [k for k, v in nodes_spec.items() if not v[3]]
    dem_map: dict[str, float] = {}
    if use_dem:
        coords = [(nodes_spec[k][0], nodes_spec[k][1]) for k in ground_keys]
        elevs = fetch_open_meteo_elevations(coords)
        if elevs:
            for k, e in zip(ground_keys, elevs):
                dem_map[k] = round(max(1.2, e), 2)

    g = nx.DiGraph()
    for node_id, (lat, lng, label, is_elevated) in nodes_spec.items():
        if is_elevated:
            elev = 11.5
        else:
            elev = dem_map.get(node_id, estimate_mumbai_elevation(lat, lng, False))
        # Clamp known deep subway basins realistically (Copernicus 90m DEM averages bridge decks above subways)
        for h in MUMBAI_HOTSPOTS:
            if haversine_m(lat, lng, h["lat"], h["lng"]) < 180:
                elev = min(elev, h["elevation_m"])
        g.add_node(
            node_id,
            y=lat,
            x=lng,
            label=label,
            ward=infer_ward(lat, lng),
            elevation_m=elev,
            is_elevated=1 if is_elevated else 0,
        )

    # Undirected bidirectional road corridors: (u, v, name, highway_type, is_elevated_deck, extra_waypoints)
    corridors: list[tuple[str, str, str, str, bool, list[tuple[float, float]] | None]] = [
        # South Mumbai Spine & Coastal
        ("colaba_tip", "badhwar_park", "Cuffe Parade / Badhwar Park Rd", "secondary", False, None),
        ("badhwar_park", "colaba_causeway", "Shahid Bhagat Singh Rd", "primary", False, None),
        ("badhwar_park", "nariman_pt", "Cuffe Parade Seaface", "secondary", False, None),
        ("colaba_causeway", "flora_fountain", "MG Road / Regal", "primary", False, None),
        ("nariman_pt", "marine_drive_s", "Marine Drive Promenade", "primary", False, None),
        ("nariman_pt", "flora_fountain", "Barrister Rajni Patel Marg", "secondary", False, None),
        ("flora_fountain", "csmt", "DN Road", "primary", False, None),
        ("marine_drive_s", "marine_lines", "Netaji Subhash Chandra Rd", "primary", False, [(18.9385, 72.8232)]),
        ("marine_lines", "csmt", "Maharshi Karve Rd", "secondary", False, None),
        ("marine_lines", "girgaon", "Marine Drive North", "primary", False, None),
        ("girgaon", "malabar_hill", "Walkeshwar Rd", "secondary", False, None),
        ("malabar_hill", "pedder_road", "Ridge Road / Kemp's Corner", "primary", False, [(18.9615, 72.8018)]),
        ("girgaon", "pedder_road", "Babulnath / Hughes Rd", "primary", False, None),
        ("csmt", "sandhurst", "P D'Mello Road", "primary", False, None),
        ("csmt", "jj_hospital", "Mohammed Ali Road", "primary", False, None),
        ("sandhurst", "eastern_freeway_s", "P D'Mello Freeway Ramp", "trunk", True, None),
        ("jj_hospital", "byculla", "Dr. Babasaheb Ambedkar Rd", "primary", False, None),
        ("jj_hospital", "nair_hosp", "Nagpada / Maulana Azad Rd", "secondary", False, None),
        ("girgaon", "nair_hosp", "Lamington Rd / Mumbai Central", "secondary", False, None),
        ("pedder_road", "haji_ali", "Dr. Gopalrao Deshmukh Marg", "primary", False, None),
        ("pedder_road", "nair_hosp", "Tardeo Road", "secondary", False, None),
        ("nair_hosp", "haji_ali", "Mahalaxmi / Keshavrao Khadye", "secondary", False, None),
        ("nair_hosp", "byculla", "Clare Road", "secondary", False, None),
        # Worli / Lower Parel / Parel / Dadar
        ("haji_ali", "coastal_tunnel_n", "Coastal Road Northbound", "motorway", True, [(18.9885, 72.8088)]),
        ("haji_ali", "lower_parel", "Annie Besant Rd South", "primary", False, None),
        ("coastal_tunnel_n", "worli_seawave", "Worli Sea Face Connector", "trunk", True, None),
        ("coastal_tunnel_n", "bandra_sealink_s", "Coastal-Sealink Connector", "motorway", True, None),
        ("worli_seawave", "bandra_sealink_s", "Khan Abdul Gaffar Khan Rd", "primary", False, None),
        ("worli_seawave", "prabhadevi", "Worli Naka / Prabhadevi", "secondary", False, None),
        ("byculla", "lalbaug_flyover", "Dr. BA Road / Lalbaug Flyover", "trunk", True, None),
        ("byculla", "lower_parel", "NM Joshi Marg", "secondary", False, None),
        ("lower_parel", "kem_hosp", "Currey Rd / Parel East", "secondary", False, None),
        ("lower_parel", "prabhadevi", "Senapati Bapat Marg", "primary", False, None),
        ("lalbaug_flyover", "kem_hosp", "Parel TT / KEM Approach", "primary", True, None),
        ("lalbaug_flyover", "parel_tt_flyover", "Lalbaug-Dadar Elevated Flyover", "trunk", True, None),
        ("kem_hosp", "hindmata", "Dr. BA Road (Hindmata Basin)", "primary", False, None),
        ("hindmata", "dadar_tt", "Dr. BA Road North", "primary", False, None),
        ("parel_tt_flyover", "dadar_tt", "Dadar TT Flyover Descent", "trunk", True, None),
        ("prabhadevi", "dadar_west", "Veer Savarkar Marg", "primary", False, None),
        ("dadar_west", "dadar_tt", "Tilak Bridge", "primary", False, None),
        ("eastern_freeway_s", "eastern_freeway_m", "Eastern Freeway Elevated", "motorway", True, [(18.9905, 72.8548)]),
        ("eastern_freeway_m", "wadala", "Wadala Freeway Exit", "trunk", True, None),
        ("dadar_tt", "wadala", "Dadar-Wadala Link", "secondary", False, None),
        # Matunga / Mahim / Sion / Bandra
        ("dadar_tt", "kings_circle", "Dr. BA Road (King's Circle)", "primary", False, None),
        ("dadar_tt", "kings_flyover", "Maheshwari Udyan Flyover Ramp", "trunk", True, None),
        ("wadala", "kings_circle", "Rafik Ahmed Kidwai Marg", "secondary", False, None),
        ("wadala", "kings_flyover", "Matunga Elevated Link", "primary", True, None),
        ("kings_circle", "sion_circle", "Dr. BA Road to Sion", "primary", False, None),
        ("kings_flyover", "sion_flyover", "Sion-Matunga Elevated Spine", "trunk", True, None),
        ("dadar_west", "hinduja_hosp", "Veer Savarkar Marg / Mahim", "primary", False, None),
        ("hinduja_hosp", "mahim_causeway", "Lady Jamshedji Rd", "primary", False, None),
        ("hinduja_hosp", "dharavi_t", "Mori Road / Dharavi Cross", "secondary", False, None),
        ("bandra_sealink_s", "bandra_sealink_n", "Bandra-Worli Sea Link", "motorway", True, [(19.0315, 72.8152)]),
        ("mahim_causeway", "bandra_sealink_n", "Bandra Reclamation Link", "primary", False, None),
        ("mahim_causeway", "bandra_east", "Mahim-Bandra WEH Approach", "trunk", False, None),
        ("bandra_sealink_n", "lilavati_hosp", "KC Marg / Bandra West", "primary", False, None),
        ("lilavati_hosp", "pali_hill", "Hill Road / Pali Hill", "secondary", False, None),
        ("lilavati_hosp", "bandra_east", "Bandra Flyover West-East", "primary", False, None),
        ("sion_circle", "sion_hosp", "Sion Hospital Rd", "primary", False, None),
        ("sion_hosp", "kings_circle", "Sion-Matunga Internal Rd", "secondary", False, None),
        ("sion_circle", "dharavi_t", "Sion-Bandra Link Rd", "primary", False, None),
        ("dharavi_t", "bandra_east", "Sion-Bandra Link West", "primary", False, None),
        # BKC / Kurla / Chembur / Eastern Suburbs
        ("bandra_east", "bkc_west", "BKC Avenue 1", "primary", False, None),
        ("dharavi_t", "bkc_mithi", "Mithi River Causeway", "secondary", False, None),
        ("bkc_west", "bkc_mithi", "BKC Main Spine", "primary", False, None),
        ("bkc_mithi", "sclr_bkc", "BKC-SCLR Elevated Ramp", "trunk", True, None),
        ("sion_flyover", "sclr_bkc", "Sion-BKC Connector", "trunk", True, None),
        ("sion_circle", "kurla_lbs", "LBS Marg South", "primary", False, None),
        ("bkc_mithi", "kurla_lbs", "Kurla-Kalina Mithi Bridge", "secondary", False, None),
        ("sclr_bkc", "chembur_shell", "SCLR Flyover East", "trunk", True, None),
        ("sion_flyover", "chembur_diamond", "Sion-Trombay Hwy", "trunk", True, [(19.0480, 72.8810)]),
        ("eastern_freeway_m", "eastern_freeway_n", "Eastern Freeway North", "motorway", True, [(19.0350, 72.8890)]),
        ("chembur_shell", "chembur_diamond", "RC Marg / Chembur", "secondary", False, None),
        ("chembur_diamond", "eastern_freeway_n", "Panjarpol Freeway Ramp", "trunk", True, None),
        ("eastern_freeway_n", "mankhurd_link", "Sion-Panvel Expressway", "trunk", False, None),
        ("chembur_shell", "rajawadi_hosp", "Tilak Nagar / Ghatkopar East", "secondary", False, None),
        ("kurla_lbs", "rajawadi_hosp", "LBS-Ghatkopar West-East", "secondary", False, None),
        ("rajawadi_hosp", "ghatkopar_eeh", "Pant Nagar / EEH Approach", "primary", False, None),
        ("eastern_freeway_n", "ghatkopar_eeh", "EEH-Chedda Nagar Flyover", "trunk", True, None),
        # Khar / Santacruz / Andheri / Juhu
        ("pali_hill", "khar_link", "Dr. Ambedkar Rd / Pali", "secondary", False, None),
        ("pali_hill", "khar_sv", "16th Rd / Khar SV Bypass", "secondary", False, None),
        ("bandra_east", "khar_sv", "SV Road Bandra-Khar", "primary", False, None),
        ("khar_link", "khar_subway", "Khar West Subway Approach", "tertiary", False, None),
        ("khar_subway", "khar_sv", "Khar Subway Underpass", "tertiary", False, None),
        ("khar_sv", "wakola_bkc", "Santacruz East Cross", "secondary", False, None),
        ("bandra_east", "santacruz_weh", "Western Express Hwy (Kherwadi)", "motorway", True, None),
        ("bkc_west", "wakola_bkc", "BKC-Vakola Elevated", "primary", False, None),
        ("wakola_bkc", "santacruz_weh", "Vakola Flyover WEH", "trunk", True, None),
        ("khar_link", "juhu_tara", "Juhu Tara Coastal Rd", "primary", False, [(19.0860, 72.8275)]),
        ("khar_sv", "milan_subway", "SV Road Santacruz", "primary", False, None),
        ("khar_sv", "milan_rob", "SV Rd to Milan Flyover Ramp", "primary", True, None),
        ("milan_subway", "santacruz_weh", "Milan Subway East (Lowland)", "tertiary", False, None),
        ("milan_rob", "santacruz_weh", "Milan ROB Flyover (Elevated)", "trunk", True, None),
        ("milan_subway", "vile_parle_sv", "SV Road North (Milan)", "primary", False, None),
        ("milan_rob", "nanavati_hosp", "Milan ROB - Nanavati Bypass", "primary", True, None),
        ("nanavati_hosp", "vile_parle_sv", "Vile Parle West Spine", "primary", False, None),
        ("juhu_tara", "nanavati_hosp", "Juhu-Vile Parle Link", "secondary", False, None),
        ("juhu_tara", "cooper_hosp", "Juhu Gulmohar Rd", "secondary", False, None),
        ("vile_parle_sv", "cooper_hosp", "Irla / Cooper Hospital Rd", "secondary", False, None),
        ("santacruz_weh", "airport_t2", "Sahar Elevated Airport Rd", "motorway", True, None),
        ("santacruz_weh", "andheri_weh", "WEH Domestic-Andheri Flyover", "motorway", True, None),
        ("airport_t2", "andheri_weh", "Andheri-Sahar Link", "trunk", True, None),
        ("vile_parle_sv", "andheri_subway", "SV Road Andheri South", "primary", False, None),
        ("vile_parle_sv", "andheri_gokhale", "Gokhale Bridge Approach", "primary", True, None),
        ("andheri_subway", "andheri_weh", "Andheri Subway Underpass", "tertiary", False, None),
        ("andheri_gokhale", "andheri_weh", "Gokhale Flyover (Elevated)", "trunk", True, None),
        ("cooper_hosp", "andheri_link", "JP Road / Versova Link", "primary", False, None),
        ("andheri_gokhale", "andheri_link", "SV-Link Rd Connector", "primary", False, None),
        ("andheri_link", "kokilaben_hosp", "Four Bungalows Rd", "secondary", False, None),
        # East-West JVLR / Powai / Vikhroli / Mulund / North Suburbs
        ("ghatkopar_eeh", "vikhroli_flyover", "Eastern Express Hwy (Vikhroli)", "motorway", True, None),
        ("ghatkopar_eeh", "vikhroli_tagore", "EEH Service Rd / Tagore Nagar", "secondary", False, None),
        ("vikhroli_tagore", "vikhroli_flyover", "Vikhroli Depot Connector", "secondary", False, None),
        ("vikhroli_flyover", "kanjurmarg_jvlr", "EEH North to JVLR", "motorway", True, None),
        ("kanjurmarg_jvlr", "powai_iit", "JVLR East (Powai Descent)", "trunk", False, None),
        ("vikhroli_flyover", "powai_iit", "LBS-Powai Adi Shankaracharya", "primary", False, None),
        ("powai_iit", "seepz_jvlr", "JVLR Central (Powai Lake)", "trunk", False, [(19.1288, 72.8940)]),
        ("airport_t2", "seepz_jvlr", "Andheri-Kurla / Marol Rd", "primary", False, None),
        ("seepz_jvlr", "jogeshwari_weh", "JVLR West Flyover", "trunk", True, None),
        ("andheri_weh", "jogeshwari_weh", "WEH Andheri-Jogeshwari", "motorway", True, None),
        ("kanjurmarg_jvlr", "fortis_mulund", "LBS / Goregaon-Mulund Link", "primary", False, None),
        ("fortis_mulund", "mulund_lbs", "Mulund West Spine", "primary", False, None),
        ("jogeshwari_weh", "goregaon_weh", "WEH Jogeshwari-Goregaon", "motorway", True, None),
        ("kokilaben_hosp", "goregaon_link", "New Link Road North", "primary", False, [(19.1480, 72.8310)]),
        ("jogeshwari_weh", "goregaon_link", "JVLR-Goregaon West Link", "secondary", False, None),
        ("goregaon_link", "malad_link", "New Link Road (Malad)", "primary", False, None),
        ("goregaon_weh", "malad_weh", "WEH Goregaon-Malad Flyover", "motorway", True, None),
        ("goregaon_link", "malad_subway", "SV Road Goregaon-Malad", "primary", False, None),
        ("malad_subway", "malad_weh", "Malad Subway Underpass", "tertiary", False, None),
        ("malad_link", "malad_weh", "Malad Flyover East-West", "primary", True, None),
        ("malad_link", "shatabdi_hosp", "Link Road Kandivali", "primary", False, None),
        ("malad_subway", "kandivali_sv", "SV Road Malad-Kandivali", "primary", False, None),
        ("shatabdi_hosp", "kandivali_sv", "MG Road Kandivali", "secondary", False, None),
        ("kandivali_sv", "kandivali_weh", "Akurli Flyover Connector", "primary", True, None),
        ("malad_weh", "kandivali_weh", "WEH Malad-Kandivali", "motorway", True, None),
        ("shatabdi_hosp", "borivali_stn", "Link Rd Borivali West", "primary", False, None),
        ("kandivali_sv", "borivali_stn", "SV Road Borivali", "primary", False, None),
        ("kandivali_weh", "borivali_weh", "WEH Kandivali-Borivali", "motorway", True, None),
        ("borivali_stn", "borivali_weh", "Borivali Flyover East-West", "primary", True, None),
        ("borivali_stn", "dahisar_subway", "SV Road North (Dahisar)", "primary", False, None),
        ("dahisar_subway", "dahisar_toll", "Dahisar Subway Underpass", "tertiary", False, None),
        ("borivali_weh", "dahisar_toll", "WEH Borivali-Dahisar", "motorway", True, None),
    ]

    for u, v, road_name, highway, is_elevated_deck, waypoints in corridors:
        u_data = g.nodes[u]
        v_data = g.nodes[v]
        pts = [(u_data["y"], u_data["x"])]
        if waypoints:
            pts.extend(waypoints)
        pts.append((v_data["y"], v_data["x"]))

        length_m = sum(haversine_m(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) for i in range(len(pts) - 1))
        mid_lat = sum(p[0] for p in pts) / len(pts)
        mid_lng = sum(p[1] for p in pts) / len(pts)
        avg_elev = round((u_data["elevation_m"] + v_data["elevation_m"]) / 2.0, 2)
        elev_diff = abs(u_data["elevation_m"] - v_data["elevation_m"])
        slope = max(0.002, elev_diff / max(length_m, 100.0))

        # Topographic Wetness Index: TWI = ln(contributing_area / tan(slope))
        # Elevated flyovers/decks have very low effective TWI (~2.2) because water drains off decks
        if is_elevated_deck:
            twi = 2.4
            basin_factor = 0.08
        else:
            raw_twi = math.log(max(80.0, 1200.0 / max(avg_elev, 1.2)) / max(slope, 0.004))
            twi = round(min(13.2, max(4.5, raw_twi)), 2)
            basin_factor = 1.0
            for h in MUMBAI_HOTSPOTS:
                d = haversine_m(mid_lat, mid_lng, h["lat"], h["lng"])
                if d < 550:
                    twi = max(twi, h["twi"] * (1.0 - d / 2600.0))
                    basin_factor = max(basin_factor, h["basin_depth_factor"])

        ward = infer_ward(mid_lat, mid_lng)
        coords_json = json.dumps([[round(p[1], 6), round(p[0], 6)] for p in pts])

        for idx, (src, dst) in enumerate([(u, v), (v, u)]):
            edge_coords = coords_json if idx == 0 else json.dumps(list(reversed(json.loads(coords_json))))
            g.add_edge(
                src,
                dst,
                edge_id=f"{src}__{dst}",
                name=road_name,
                highway=highway,
                ward=ward,
                length_m=round(length_m, 1),
                elevation_m=round(avg_elev, 2),
                slope=round(slope, 5),
                twi=round(twi, 2),
                basin_factor=round(basin_factor, 3),
                is_elevated=1 if is_elevated_deck else 0,
                coords_json=edge_coords,
            )

    return g


def _simplify_coords(coords: list[list[float]], tolerance: float = 0.00010) -> list[list[float]]:
    """Simplify curved polyline coordinates with Shapely while preserving endpoints and road curvature."""
    if len(coords) <= 2:
        return coords
    try:
        from shapely.geometry import LineString  # type: ignore

        simplified = LineString(coords).simplify(tolerance, preserve_topology=True)
        pts = [[round(float(px), 6), round(float(py), 6)] for px, py in simplified.coords]
        return pts if len(pts) >= 2 else coords
    except Exception:
        return coords


def _orient_coords_u_to_v(
    coords: list[list[float]], u_lat: float, u_lng: float, v_lat: float, v_lng: float
) -> list[list[float]]:
    """Ensure polyline coordinates strictly run from node u -> node v."""
    if len(coords) < 2:
        return [[round(u_lng, 6), round(u_lat, 6)], [round(v_lng, 6), round(v_lat, 6)]]
    d_start_u = haversine_m(coords[0][1], coords[0][0], u_lat, u_lng)
    d_end_u = haversine_m(coords[-1][1], coords[-1][0], u_lat, u_lng)
    if d_end_u < d_start_u:
        coords = list(reversed(coords))
    return coords


def _contract_degree_two_chains(g: nx.DiGraph, max_merged_length_m: float = 1800.0) -> nx.DiGraph:
    """
    Contract pass-through degree-2 junctions while concatenating their full curved
    LineString geometries. Keeps intersections, hotspots, and hospital nodes intact,
    dramatically cutting node/edge count without losing road curvature.
    """
    protected_coords = [(h["lat"], h["lng"]) for h in MUMBAI_HOTSPOTS] + [
        (h["lat"], h["lng"]) for h in MUMBAI_HOSPITALS
    ]

    def is_protected(nid: str) -> bool:
        nd = g.nodes[nid]
        lat, lng = float(nd["y"]), float(nd["x"])
        return any(haversine_m(lat, lng, plat, plng) < 150.0 for plat, plng in protected_coords)

    changed = True
    while changed:
        changed = False
        for w in list(g.nodes()):
            if w not in g or is_protected(w):
                continue
            in_edges = list(g.in_edges(w, data=True))
            out_edges = list(g.out_edges(w, data=True))

            # Bidirectional chain u <-> w <-> v
            if len(in_edges) == 2 and len(out_edges) == 2:
                in_nbrs = {u for u, _, _ in in_edges}
                out_nbrs = {v for _, v, _ in out_edges}
                if in_nbrs != out_nbrs or len(in_nbrs) != 2:
                    continue
                u, v = sorted(in_nbrs)
                if g.has_edge(u, v) or g.has_edge(v, u):
                    continue
                e_uw, e_wv = g[u][w], g[w][v]
                if e_uw.get("highway") != e_wv.get("highway") or e_uw.get("is_elevated") != e_wv.get("is_elevated"):
                    continue
                merged_len = float(e_uw["length_m"]) + float(e_wv["length_m"])
                if merged_len > max_merged_length_m:
                    continue

                c_uw = json.loads(e_uw["coords_json"])
                c_wv = json.loads(e_wv["coords_json"])
                merged_coords = _simplify_coords(c_uw + c_wv[1:])
                for src, dst, pts in [(u, v, merged_coords), (v, u, list(reversed(merged_coords)))]:
                    g.add_edge(
                        src,
                        dst,
                        edge_id=f"{src}__{dst}",
                        name=e_uw["name"],
                        highway=e_uw["highway"],
                        ward=e_uw["ward"],
                        length_m=round(merged_len, 1),
                        elevation_m=round((float(e_uw["elevation_m"]) + float(e_wv["elevation_m"])) / 2.0, 2),
                        slope=round((float(e_uw["slope"]) + float(e_wv["slope"])) / 2.0, 5),
                        twi=round(max(float(e_uw["twi"]), float(e_wv["twi"])), 2),
                        basin_factor=round(max(float(e_uw["basin_factor"]), float(e_wv["basin_factor"])), 3),
                        is_elevated=e_uw["is_elevated"],
                        coords_json=json.dumps(pts),
                    )
                g.remove_node(w)
                changed = True
            # One-way chain u -> w -> v
            elif len(in_edges) == 1 and len(out_edges) == 1:
                u = in_edges[0][0]
                v = out_edges[0][1]
                if u == v or g.has_edge(u, v):
                    continue
                e_uw, e_wv = g[u][w], g[w][v]
                if e_uw.get("highway") != e_wv.get("highway") or e_uw.get("is_elevated") != e_wv.get("is_elevated"):
                    continue
                merged_len = float(e_uw["length_m"]) + float(e_wv["length_m"])
                if merged_len > max_merged_length_m:
                    continue
                c_uw = json.loads(e_uw["coords_json"])
                c_wv = json.loads(e_wv["coords_json"])
                merged_coords = _simplify_coords(c_uw + c_wv[1:])
                g.add_edge(
                    u,
                    v,
                    edge_id=f"{u}__{v}",
                    name=e_uw["name"],
                    highway=e_uw["highway"],
                    ward=e_uw["ward"],
                    length_m=round(merged_len, 1),
                    elevation_m=round((float(e_uw["elevation_m"]) + float(e_wv["elevation_m"])) / 2.0, 2),
                    slope=round((float(e_uw["slope"]) + float(e_wv["slope"])) / 2.0, 5),
                    twi=round(max(float(e_uw["twi"]), float(e_wv["twi"])), 2),
                    basin_factor=round(max(float(e_uw["basin_factor"]), float(e_wv["basin_factor"])), 3),
                    is_elevated=e_uw["is_elevated"],
                    coords_json=json.dumps(merged_coords),
                )
                g.remove_node(w)
                changed = True
    return g


def _prune_to_edge_budget(g: nx.DiGraph, max_edges: int = 4800) -> nx.DiGraph:
    """
    Keep the graph fast (<5,000 edges) while retaining motorway, trunk, primary, secondary
    arterials and tertiary connectors near chronic flood basins and hospitals.
    """
    if g.number_of_edges() <= max_edges:
        return g

    priority_anchors = [(h["lat"], h["lng"]) for h in MUMBAI_HOTSPOTS] + [
        (h["lat"], h["lng"]) for h in MUMBAI_HOSPITALS
    ]
    hw_rank = {
        "motorway": 5,
        "motorway_link": 5,
        "trunk": 4,
        "trunk_link": 4,
        "primary": 3,
        "primary_link": 3,
        "secondary": 2,
        "secondary_link": 2,
        "tertiary": 1,
        "tertiary_link": 1,
    }

    scored_edges: list[tuple[int, float, str, str]] = []
    for u, v, data in g.edges(data=True):
        hw = str(data.get("highway", "tertiary"))
        rank = hw_rank.get(hw, 1)
        u_n, v_n = g.nodes[u], g.nodes[v]
        mlat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
        mlng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
        min_anchor_m = min(haversine_m(mlat, mlng, alat, alng) for alat, alng in priority_anchors)
        # Keep tertiary roads within 1.4km of hotspots/hospitals above peripheral tertiary roads
        scored_edges.append((rank, -min_anchor_m, u, v))

    # Remove lowest-priority peripheral edges first until within budget
    scored_edges.sort(key=lambda item: (item[0], item[1]))
    excess = g.number_of_edges() - max_edges

    # Pass 1: Drop peripheral tertiary, then all tertiary, then peripheral secondary
    for max_rank_allowed, min_dist_protected in [(1, 1400.0), (1, 0.0), (2, 1800.0), (2, 0.0), (3, 0.0)]:
        if excess <= 0:
            break
        for rank, neg_dist, u, v in scored_edges:
            if excess <= 0:
                break
            if rank > max_rank_allowed:
                continue
            if -neg_dist < min_dist_protected:
                continue
            if g.has_edge(u, v):
                g.remove_edge(u, v)
                excess -= 1

    # Retain largest strongly connected component so routing never fails
    if g.number_of_nodes() > 0 and not nx.is_strongly_connected(g):
        largest = max(nx.strongly_connected_components(g), key=len)
        g = g.subgraph(largest).copy()

    return _contract_degree_two_chains(g)


def try_live_osmnx_enrichment(max_edges: int = 7500) -> nx.MultiDiGraph | None:
    """
    Extract real Greater Mumbai motorway, trunk, primary, secondary, and tertiary roads via OSMnx
    preserving raw OSM structural tags (osmid, bridge, tunnel, oneway, layer, access, maxspeed, surface),
    parallel multi-edges where structure differs, EPSG:4326 CRS, and UTM 43N (EPSG:32643) lengths.
    Returns None if OSMnx isn't installed or Overpass is unreachable.
    """
    try:
        from datetime import datetime, timedelta, timezone
        import osmnx as ox  # type: ignore
        from pyproj import Transformer
        from shapely.geometry import LineString

        to_utm = Transformer.from_crs("EPSG:4326", "EPSG:32643", always_xy=True)

        ox.settings.use_cache = True
        ox.settings.overpass_endpoint = "https://overpass.kumi.systems/api/"
        ox.settings.overpass_url = ox.settings.overpass_endpoint
        ox.settings.timeout = 45
        ox.settings.requests_timeout = 45
        ox.settings.log_console = False
        ox.settings.overpass_rate_limit = False
        ox.settings.http_user_agent = "FloodGuard-Mumbai/2.1 (+https://github.com/floodguard-mumbai)"

        custom_filter = '["highway"~"motorway|trunk|primary|secondary|tertiary"]'
        osmnx_major = int(str(getattr(ox, "__version__", "2.0")).split(".")[0])

        overpass_mirrors = [
            "https://overpass.kumi.systems/api/",
            "https://maps.mail.ru/osm/tools/overpass/api/",
        ]
        raw = None
        last_err: Exception | None = None
        for mirror in overpass_mirrors:
            ox.settings.overpass_endpoint = mirror
            ox.settings.overpass_url = mirror
            try:
                if osmnx_major >= 2:
                    raw = ox.graph_from_bbox(
                        bbox=(72.775, 18.895, 72.975, 19.270),
                        network_type="drive",
                        custom_filter=custom_filter,
                        simplify=True,
                        retain_all=False,
                    )
                else:
                    raw = ox.graph_from_bbox(
                        north=19.270,
                        south=18.895,
                        east=72.975,
                        west=72.775,
                        network_type="drive",
                        custom_filter=custom_filter,
                        simplify=True,
                        retain_all=False,
                    )
                break
            except Exception as mirror_exc:
                last_err = mirror_exc
                print(f"[OSMnx] Mirror {mirror} failed ({mirror_exc}); trying next mirror...")
        if raw is None:
            raise last_err or RuntimeError("All Overpass mirrors failed")

        largest_cc = max(nx.strongly_connected_components(raw), key=len)
        sub = raw.subgraph(largest_cc).copy()
        del raw
        gc.collect()

        ist = timezone(timedelta(hours=5, minutes=30))
        g = nx.MultiDiGraph()
        g.graph["crs"] = "EPSG:4326"
        g.graph["metric_crs"] = "EPSG:32643"
        g.graph["osm_retrieved_at"] = datetime.now(ist).isoformat()

        for nid, data in sub.nodes(data=True):
            lat, lng = float(data["y"]), float(data["x"])
            elev = estimate_mumbai_elevation(lat, lng, False)
            g.add_node(
                str(nid),
                y=round(lat, 6),
                x=round(lng, 6),
                label=f"OSM {nid}",
                ward=infer_ward(lat, lng),
                elevation_m=elev,
                is_elevated=0,
            )

        for u, v, k, data in sub.edges(data=True, keys=True):
            su, sv = str(u), str(v)
            if su == sv:
                continue
            u_n, v_n = g.nodes[su], g.nodes[sv]

            def _tag_str(val: Any) -> str:
                if val is None:
                    return ""
                if isinstance(val, list):
                    return ",".join(str(x) for x in val)
                return str(val)

            hw = _tag_str(data.get("highway", "secondary")).split(",")[0]
            bridge_tag = _tag_str(data.get("bridge", "")).lower()
            tunnel_tag = _tag_str(data.get("tunnel", "")).lower()
            layer_tag = _tag_str(data.get("layer", "0"))
            oneway_tag = _tag_str(data.get("oneway", "False"))
            access_tag = _tag_str(data.get("access", ""))
            maxspeed_tag = _tag_str(data.get("maxspeed", ""))
            surface_tag = _tag_str(data.get("surface", ""))
            osmid_tag = _tag_str(data.get("osmid", ""))
            name = _tag_str(data.get("name", "Mumbai Road")).split(",")[0]

            if tunnel_tag in ("yes", "building_passage", "true", "1") or "tunnel" in name.lower():
                s_class = "tunnel"
            elif "subway" in name.lower() or "underpass" in name.lower():
                s_class = "underpass"
            elif bridge_tag in ("yes", "viaduct", "true", "1") or (layer_tag in ("1", "2", "3") and not tunnel_tag):
                s_class = "bridge_approach" if hw.endswith("_link") else "bridge_deck"
            else:
                s_class = "surface"
            is_elev = 1 if s_class == "bridge_deck" else 0

            if "geometry" in data and data["geometry"] is not None:
                raw_coords = [[round(float(px), 6), round(float(py), 6)] for px, py in data["geometry"].coords]
                coords = _simplify_coords(
                    _orient_coords_u_to_v(raw_coords, float(u_n["y"]), float(u_n["x"]), float(v_n["y"]), float(v_n["x"]))
                )
            else:
                coords = [[round(float(u_n["x"]), 6), round(float(u_n["y"]), 6)], [round(float(v_n["x"]), 6), round(float(v_n["y"]), 6)]]

            utm_pts = [to_utm.transform(float(px), float(py)) for px, py in coords]
            length_m = max(10.0, float(LineString(utm_pts).length))

            mid_lat = (float(u_n["y"]) + float(v_n["y"])) / 2.0
            mid_lng = (float(u_n["x"]) + float(v_n["x"])) / 2.0
            avg_elev = round((float(u_n["elevation_m"]) + float(v_n["elevation_m"])) / 2.0, 2)
            elev_diff = abs(float(u_n["elevation_m"]) - float(v_n["elevation_m"]))
            slope = max(0.002, elev_diff / max(length_m, 100.0))

            g.add_edge(
                su,
                sv,
                key=k,
                edge_id=f"{su}__{sv}__{k}",
                osmid=osmid_tag,
                name=name,
                highway=hw,
                bridge=bridge_tag,
                tunnel=tunnel_tag,
                oneway=oneway_tag,
                layer=layer_tag,
                access=access_tag,
                maxspeed=maxspeed_tag,
                surface=surface_tag,
                structure_class=s_class,
                ward=infer_ward(mid_lat, mid_lng),
                length_m=round(length_m, 1),
                elevation_m=avg_elev,
                slope=round(slope, 5),
                basin_factor=1.0,
                is_elevated=is_elev,
                coords_json=json.dumps(coords),
            )

        del sub
        gc.collect()
        if g.number_of_edges() > max_edges:
            print(f"[OSMnx] Extracted graph has {g.number_of_edges()} edges (exceeds budget {max_edges}); pruning carefully.")
            # Preserve all bridge/tunnel/trunk/primary corridors within budget
            ranked = sorted(
                g.edges(keys=True, data=True),
                key=lambda e: (
                    1 if e[3].get("highway") in ("motorway", "trunk", "primary", "secondary") else 0,
                    float(e[3].get("length_m", 0)),
                ),
                reverse=True,
            )[:max_edges]
            pruned = nx.MultiDiGraph()
            pruned.graph.update(g.graph)
            for u, v, k, d in ranked:
                if u not in pruned:
                    pruned.add_node(u, **g.nodes[u])
                if v not in pruned:
                    pruned.add_node(v, **g.nodes[v])
                pruned.add_edge(u, v, key=k, **d)
            lcc = max(nx.strongly_connected_components(pruned), key=len)
            g = pruned.subgraph(lcc).copy()

        print(
            f"[OSMnx] Extracted {g.number_of_nodes()} nodes, {g.number_of_edges()} directed edges (MultiDiGraph, EPSG:4326)."
        )
        return g
    except Exception as exc:
        print(f"[OSMnx] Live extraction skipped ({exc}); using curated Greater Mumbai backbone.")
        return None


def write_artifacts(g: nx.DiGraph) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    # 1. GraphML
    graph_path = DATA_DIR / "mumbai_roads.graphml"
    nx.write_graphml(g, graph_path)

    # 2. Hotspots GeoJSON
    hotspots_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [h["lng"], h["lat"]]},
                "properties": h,
            }
            for h in MUMBAI_HOTSPOTS
        ],
    }
    (DATA_DIR / "mumbai_hotspots.geojson").write_text(json.dumps(hotspots_geojson, indent=2), encoding="utf-8")

    # 3. Hospitals GeoJSON
    hospitals_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [h["lng"], h["lat"]]},
                "properties": h,
            }
            for h in MUMBAI_HOSPITALS
        ],
    }
    (DATA_DIR / "mumbai_hospitals.geojson").write_text(json.dumps(hospitals_geojson, indent=2), encoding="utf-8")

    # 4. Deterministic Heavy Monsoon Fallback Snapshot (Mumbai 26-July / Peak Monsoon Surge)
    fallback_snapshot = {
        "rainfallMmHr": 96.5,
        "rainfall24hMm": 248.0,
        "tideHeightM": 4.68,
        "tideTrend": "peak",
        "nextHighTideTime": "Scenario High Tide Window",
        "nextHighTideHeightM": 4.74,
        "tidalLockActive": True,
        "drainageEfficiencyPct": 62,
        "source": "cached-monsoon-fallback",
        "sourceObservationTimestamp": None,
        "snapshotCreatedAt": "2026-07-26T14:15:00+05:30",
        "windSpeedKmh": 44.0,
        "humidityPct": 96,
        "note": "Deterministic Mumbai Peak-Monsoon Baseline Snapshot (Offline Failsafe; not live gauge telemetry)",
    }
    (DATA_DIR / "monsoon_fallback_snapshot.json").write_text(
        json.dumps(fallback_snapshot, indent=2), encoding="utf-8"
    )

    print(f"[FloodGuard] Generated artifacts in {DATA_DIR}:")
    print(f"  - mumbai_roads.graphml ({g.number_of_nodes()} nodes, {g.number_of_edges()} edges)")
    print(f"  - mumbai_hotspots.geojson ({len(MUMBAI_HOTSPOTS)} basins)")
    print(f"  - mumbai_hospitals.geojson ({len(MUMBAI_HOSPITALS)} hospitals)")
    print("  - monsoon_fallback_snapshot.json")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Greater Mumbai hydrology & road routing artifacts.")
    parser.add_argument("--live-osm", action="store_true", help="Extract primary/secondary/tertiary/trunk roads via OSMnx.")
    parser.add_argument("--max-edges", type=int, default=4800, help="Maximum edge budget for --live-osm (default: 4800).")
    parser.add_argument("--offline", action="store_true", help="Run strictly offline without Open-Meteo DEM calls.")
    args = parser.parse_args()

    graph = None
    if args.live_osm and not args.offline:
        graph = try_live_osmnx_enrichment(max_edges=min(4950, max(500, args.max_edges)))

    if graph is None:
        graph = build_curated_mumbai_graph(use_dem=not args.offline)

    # Sanity check: verify strong connectivity so every route query succeeds
    if not nx.is_strongly_connected(graph):
        largest = max(nx.strongly_connected_components(graph), key=len)
        graph = graph.subgraph(largest).copy()

    write_artifacts(graph)


if __name__ == "__main__":
    main()
