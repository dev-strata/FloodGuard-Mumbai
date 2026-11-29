# FloodGuard Mumbai
**Software-Only Urban Waterlogging Intelligence, Evidence Verification, Safe Routing & Emergency Decision-Support Platform**

Built around the five-stage operational lifecycle: **PREDICT → OBSERVE → VERIFY → RESPOND → LEARN**.

> [!IMPORTANT]
> FloodGuard Mumbai provides transparent heuristic hydrological risk screening (`v2.1-heuristic`) and research-grade decision support. It is **not** a calibrated 2D hydrodynamic depth/velocity solver, and does not claim verified drainage pipe capacity across unmapped BMC stormwater corridors (`drainage_capacity_known = false`).

---

## Monorepo Architecture

```text
floodguard-mumbai/
├── README.md
├── .env.example
├── docs/
│   └── ARCHITECTURE_AND_VALIDATION.md   # Deep architecture, CRS, model & validation guide
├── shared/                              # Shared TypeScript domain contracts & Mumbai constants
├── scripts/                             # Offline geospatial graph & DEM enrichment (EPSG:32643)
├── backend/
│   ├── migrations/                      # Idempotent PostgreSQL / Supabase RLS & RPC migrations
│   ├── app/                             # FastAPI routers, v2.1 risk engine, verification, A* routing
│   └── tests/                           # Unit, resilience, security, routing & live DB RLS suites
├── web/                                 # Next.js Command Centre (/citizen, /dispatch, /admin)
└── mobile/                              # React Native (Expo) App + Offline Queue Test Suite
```

---

## Key Capabilities & Scientific Honesty

- **Versioned Heuristic Risk Engine (`v2.1-heuristic`, `backend/app/services/hydrology.py`)**:
  - Combines Open-Meteo gridded Numerical Weather Prediction (NWP) rainfall + coastal sea-level proxy with offline-enriched DEM elevation, slope, HAND proxy (`hand_proxy_m`), built-up imperviousness proxy, and road structure class (`bridge_deck`, `bridge_approach`, `tunnel`, `underpass`, `surface`).
  - Terrain susceptibility is strictly bounded (`<= 28` pts); a strictly monotonic rainfall gate ensures dry conditions (`0.0 mm/hr`) produce minimal risk (`<= 8`), decoupling `riskScore` (`0–100`) cleanly from `dataQualityLevel` (`low` / `medium` / `high`).
  - Uncalibrated model-predicted depth (`cm`) and drainage recovery minutes have been removed.
- **Five-State Evidence Verification & Simulated Sensors (`backend/app/services/verification.py`)**:
  - Citizen reports are strictly PII-free, have EXIF/PNG metadata stripped on upload, strip client reporter identity from public APIs, and always start as `reported`.
  - Multi-report matching only triggers across distinct report IDs and distinct `clientReportId`s.
  - Software-only simulated IoT gauges (`isSimulated = true`) produce ephemeral `SIMULATED_SCENARIO_CORRELATION` map overlays and **never** mutate citizen evidence states.
- **Mathematically Admissible & Consistent A\* Routing (`backend/app/services/routing.py`)**:
  - Compares shortest travel-time routes vs. hazard-aware detours using road clearances, structure classes, and non-negative monotonic hazard edge penalties (`MAX_EDGE_SPEED_MULT = 1.40 >= 1.35`).
  - Live routes exclude simulated sensor correlations (`allow_simulated = false`) and reject out-of-coverage snaps beyond `2500 m`.
- **Fail-Closed Operator Authentication & Hardened Persistence (`backend/app/services/security.py`, `supabase_db.py`)**:
  - Operator sessions use `HttpOnly` + `SameSite=Lax` HMAC-SHA256 cookies (`fg_operator_session`) with CSRF origin checks and fail-closed `APP_ENV=production` startup/auth guards when `OPERATOR_PASSCODE` or `OPERATOR_SESSION_SECRET` is missing.
  - Persistent Postgres storage via Supabase (`SERVICE_ROLE_KEY` server-side only), sanitised read-only public views (`public_flood_reports_view`, `public_incidents_view`, `public_simulated_sensors_view`), atomic report-transition RPC (`transition_flood_report_atomic`), HTTP `503` on critical operator write failures, and atomic JSON local fallback.

---

## Quick Start

### 1. Environment Setup
Copy `.env.example` to `backend/.env` and configure required variables:
- `OPERATOR_PASSCODE` and `OPERATOR_SESSION_SECRET` (required in `production`; no default passcode is embedded in frontend bundles)
- `APP_ENV=development` (or `production` for hardened cookies & fail-closed checks)
- `EXPECTED_WORKERS=1` (in-memory rate limiter assumes single worker; configure Redis if scaling horizontally)
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` (backend only—never expose `SUPABASE_SERVICE_ROLE_KEY` in `web/` or `mobile/`)

### 2. Supabase Schema & Hardening Migration
Run `backend/supabase_schema.sql` for fresh databases, or `backend/migrations/001_research_alignment_hardening.sql` for existing deployments, in the Supabase SQL Editor.

### 3. Geospatial Feature Enrichment (Optional Refresh)
```bash
backend\.venv\Scripts\python.exe scripts/enrich_mumbai_features.py
```
Uses `EPSG:4326` serialization with `EPSG:32643` (UTM Zone 43N) metric length/buffer/distance calculations.

### 4. Run Backend + Run Regression Tests
```bash
cd backend
.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```
Run backend tests:
```bash
cd backend
.venv\Scripts\python.exe -m pytest -v
```

### 5. Run Web Command Centre & Mobile App
```bash
cd web
npm install
npm run typecheck
npm run lint
npm run build
npm run dev
```
Routes: `/` (Role Gateway), `/citizen`, `/dispatch`, `/admin`, and `/mobile-map`.

```bash
cd mobile
npm install
npm run typecheck
npm test
npx expo start
```

For full technical documentation, risk formulas, data caveats, and validation checklists, see [`docs/ARCHITECTURE_AND_VALIDATION.md`](docs/ARCHITECTURE_AND_VALIDATION.md).
