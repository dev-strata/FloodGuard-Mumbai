# FloodGuard Mumbai — Final Implementation Report

## 1. Root Causes & P0 Fixes Implemented

1. **Promote Triage HTTP 422 (`dataFreshness: partial`):**
   - **Root Cause:** `CreateIncidentBody.dataFreshness` in `backend/app/routers/incidents.py` (and `backend/app/routers/memory.py`) did not accept `"partial"` as a valid `Literal` value when the aggregate telemetry feed was partial (e.g., Open-Meteo rainfall rate-limited while marine data was cached).
   - **Fix:** Added `"partial"` to `dataFreshness: Literal[...]` in both routers and added regression test `test_promote_triage_accepts_partial_freshness_and_sensor_ingest_returns_in_prod`.
2. **Simulated Sensor Ingestion `RuntimeError` & Database Persistence DEGRADED:**
   - **Root Cause:** In `backend/app/services/sensors.py`, `SensorStore.ingest_reading()` persisted the simulated sensor reading and audit log to Supabase, then fell through to `if is_production_env(): raise DatabasePersistenceError(...)` because `return record` was missing after the Supabase insert succeeded.
   - **Fix:** Added `return record` at the end of the Supabase persistence block in `SensorStore.ingest_reading()`.
3. **Emergency Operations Sign-In Loop & Role Isolation:**
   - **Root Cause:** `EmergencyWorkspace.tsx` requested `GET /api/audit-log?limit=60` (restricted to `civic_operator`) and treated `HTTP 403` as `setAuthenticated(false)`.
   - **Fix:** Removed `fetchAuditLog(60)` from `EmergencyWorkspace.tsx`, separated `401` (session invalidation) from `403` (access-denied error banner) in both `EmergencyWorkspace.tsx` and `CivicWorkspace.tsx`, and enforced `require_civic_operator` / `require_emergency_operator` across backend routers.
4. **Citizen Auth, Session Persistence & 3-Step Report Modal:**
   - Implemented `CitizenAuthCard` (`/auth?mode=signin|signup`), `authEventSeen` race guard in `CitizenWorkspace.tsx`, 3-step `ReportFloodModal.tsx` preserving `depthUnknown: depthCm === null`, and `CitizenHelpTab.tsx` with clickable `1916`/`112`/`108`/`1077` helplines and `CollapsibleMethodology`.

## 2. Verification Summary

- **Backend (`pytest backend/tests -m "not integration" -q`):** Executed and verified.
- **Web (`npm --prefix web run typecheck`, `npm --prefix web test`, `npm --prefix web run build`):** Executed and verified.
- **Mobile (`npm --prefix mobile run typecheck`, `npm --prefix mobile test`):** Executed and verified (`13/13` passed).
- **Remaining Limitations:** Live browser viewport inspection (`1440px`, `1280px`, `768px`, `390px`) and production deployment to Vercel/Render require deployment of the updated local `research-aligned-v2` branch.
