# FloodGuard Mumbai (PS-03)
**Predictive Urban Waterlogging, Vehicle-Clearance Routing & Emergency Dispatch Platform**

Built for Greater Mumbai using **100% free, zero-billing-wall APIs** (Open-Meteo Weather & Marine, OpenStreetMap/OSMnx, OpenFreeMap/Carto MapLibre vector tiles, and Supabase PostGIS + Realtime) with zero login/auth friction.

---

## Monorepo Architecture

```text
floodguard-mumbai/
├── README.md
├── .env.example
├── shared/                     # Shared TypeScript contracts & Mumbai constants
├── scripts/                    # Offline geospatial pre-processor (OSMnx + TWI + DEM)
├── backend/                    # Python + FastAPI hydrology, routing & emergency engine
├── web/                        # Next.js 15 + Tailwind + MapLibre GL JS Command Centre
└── mobile/                     # React Native (Expo + TypeScript) Citizen & Responder App
```

## Key Capabilities
- **Tidal-Lock Hydrology Engine (`backend/app/services/hydrology.py`)**: Combines live Open-Meteo rainfall intensity (`mm/hr`), Arabian Sea tide levels (`>= 4.2m` tidal-lock outfall back-pressure), Topographic Wetness Index (`TWI`), and drainage efficiency (`%`) to predict per-segment depth (`cm`) and Drainage Recovery ETA.
- **Vehicle-Clearance Safe Router (`backend/app/services/routing.py`)**: NetworkX A* router parameterized by vehicle wading clearance (`Pedestrian 15cm`, `2-Wheeler 15cm`, `Sedan 20cm`, `SUV 38cm`, `Ambulance 35cm`, `Heavy Rescue 65cm`) with side-by-side comparison against standard shortest GPS routing.
- **Medical Isolation & 108 Standby Engine (`backend/app/services/emergency.py`)**: Dynamically flags restricted/isolated hospitals, estimates citizens in delayed ambulance zones, places 108 ambulance pre-staging pins on dry elevated decks, and generates a P0/P1/P2 BMC Civic Action Playbook.
- **Resilience & Offline Failsafe**: 15-minute TTL cache on Open-Meteo responses, deterministic Mumbai heavy-monsoon snapshot (`backend/data/monsoon_fallback_snapshot.json`), and a 1-click **Offline Demo Mode** toggle on Web & Mobile.
- **Live Crowdsourced Ground Truth**: Citizens submit 1-tap GPS + camera waterlogging reports that immediately override adjacent road segments and recalculate detours.

---

## Quick Start

### 1. Pre-process Geospatial Artifacts (already pre-generated in `backend/data/`)
```bash
python scripts/build_mumbai_graph.py          # Uses Copernicus DEM + Mumbai arterial backbone
# Optional full live OSMnx extraction:
# pip install -r scripts/requirements.txt && python scripts/build_mumbai_graph.py --live-osm
```

### 2. Run the FastAPI Hydrology & Routing Backend
```bash
cd backend
python -m venv .venv
.venv\Scripts\activate      # Windows (or source .venv/bin/activate on macOS/Linux)
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
Health check: `http://localhost:8000/health` • Swagger docs: `http://localhost:8000/docs`

### 3. Run the Web Command Centre (Next.js + MapLibre GL JS)
```bash
cd web
npm install
npm run dev
```
Open `http://localhost:3000`. Use the top bar to switch between **Citizen**, **Emergency Dispatch**, and **Civic Admin**, toggle **Dark/Light Mode**, or activate **Offline Monsoon** demo mode.

### 4. Run the Mobile App (Expo React Native)
```bash
cd mobile
npm install
npx expo start
```
To build an installable Android APK via EAS:
```bash
eas build -p android --profile preview
```

### 5. Optional Supabase PostGIS Setup
Run `backend/supabase_schema.sql` in your free-tier Supabase SQL Editor and copy keys into `.env`. Without Supabase keys, the backend automatically uses its built-in local spatial store (`backend/data/local_reports.json`).
