# FloodGuard Mumbai — Architecture, Risk Model & Validation Specification

## 1. Operational Intelligence Lifecycle

FloodGuard Mumbai structures urban monsoon decision-support into five decoupled stages:

1. **PREDICT**: Fetch live Open-Meteo Weather NWP & Marine coastal sea-level proxy (with 15-minute TTL cache and synthetic heavy-monsoon fallback baseline), combine with offline-enriched DEM/road geometry (`v2.1-heuristic`), and emit per-segment `riskScore` (`0–100`) alongside `dataQualityLevel`.
2. **OBSERVE**: Ingest anonymous citizen submissions (`POST /api/reports`) with UUID deduplication (`clientReportId`), server-side EXIF/PNG metadata stripping, and optional operator-triggered software-only virtual gauge events (`POST /api/sensors/ingest`, `isSimulated = true`).
3. **VERIFY**: Keep `predicted_risk`, `reported`, `corroborated`, `verified`, and `rejected` evidence truth strictly isolated from `operationalStatus` (`active` | `resolved`) and `isSimulatedCorrelation`. Simulated gauges never alter citizen `evidenceStatus`.
4. **RESPOND**: Route vehicles with a mathematically admissible & consistent A\* solver (`routing.py`), surface 108 emergency hospital isolation buffers and elevated pre-staging decks (`/dispatch`), and manage persistent civic incidents (`new -> reviewing -> acknowledged -> assigned -> in_progress -> resolved | rejected`) with deterministic rule triggers (`/admin`).
5. **LEARN**: Compare observed citizen/incident outcomes against `HISTORICAL_REFERENCE_EVENTS` (labelled `unverified_historical_reference` with `lat: null, lng: null`) and real `incident_outcomes` rows (with `MIN_REAL_OUTCOMES_FOR_METRICS = 20` threshold before computing empirical precision/recall metrics).

---

## 2. Heuristic Risk Engine (`v2.1-heuristic`)

Implemented in `backend/app/services/hydrology.py` (`compute_segment_risk`):

- **Non-finite Input Guard**: Raises `ValueError` on `NaN` or `inf` inputs rather than clamping silent bad values.
- **Normalized Dynamic Loads**:
  - `rain_1h_norm = min(rainfall_1h_mm / 100.0, 1.0)`
  - `rain_acc_norm = min(rainfall_6h_mm / 220.0, 1.0)`
  - `rain_load = 0.65 * rain_1h_norm + 0.35 * rain_acc_norm`
  - **Strictly Monotonic Rainfall Gate**: When `rainfall_1h_mm == 0` and `rainfall_6h_mm == 0`, total rain-activated hazard is gated so dry conditions yield low scores (`<= 8`). Small rainfalls (`0.001 -> 0.1 -> 1.0 -> 5.0 -> 85.0 mm/hr`) produce strictly increasing risk scores.
- **Bounded Terrain Component (`<= 28.0`)**:
  - Computed from `elevation_m`, `hand_proxy_m` (Height Above Nearest Drainage channel/creek proxy), `slope_pct`, and `imperviousness_proxy_pct`, bounded to at most `28.0` points so dry lowlands never look flooded during clear weather.
- **Drainage & Structure Modifiers**:
  - Explicit `structure_class` (`bridge_deck`, `bridge_approach`, `tunnel`, `underpass`, `surface`, `unclassified`) applies elevated deck relief vs. subway/underpass pooling penalties.
  - `near_mapped_pumping_station` (mapped proximity only) is separated cleanly from `drainage_capacity_known` (presently `false` across unmapped BMC stormwater pipes, always emitting `"local_swd_drainage_capacity"` in `missingInputs`).
- **Tidal-Lock Backpressure**: Activates progressively above `4.0 m` (`TIDAL_LOCK_THRESHOLD_M = 4.2`) when terrain `elevation_m <= 6.5` or `hand_proxy_m <= 3.5` under active rainfall.
- **Score vs. Data Quality Decoupling**:
  - `riskScore` (`0–100`) and `riskCategory` (`low`, `moderate`, `high`, `severe`) reflect heuristic hazard exposure only.
  - `dataQualityLevel` (`high`, `medium`, `low`) reflects missing inputs (`local_swd_drainage_capacity`, `live_weather_observation`, `stale_or_invalid_telemetry`, `cached_offline_telemetry`) and never inflates or suppresses `riskScore`.
- **Scenario Rainfall Scaling**: `resolve_telemetry(...)` scales `rainfall1hMm`, `rainfall6hMm`, and `forecastNext1hMm` coherently from `rainfallDurationHours` and `drainInterventionBoostPct`.

---

## 3. Geospatial Provenance, CRS & Data Limitations

- **Coordinate Reference Systems**:
  - Storage & API serialization (GeoJSON, GraphML attributes): **`EPSG:4326`** (WGS 84 lat/lng).
  - Metric computation (`scripts/enrich_mumbai_features.py`, `routing.py`, `verification.py`, `emergency.py`): **`EPSG:32643`** (WGS 84 / UTM Zone 43N) via `pyproj` (`Transformer(..., always_xy=True)`) and `shapely`. No rough `111,000 * deg` Euclidean formulas remain in production distance or length calculations.
- **Graph Dataset**: `1,183` nodes and `1,968` edges (backed up at `backend/data/mumbai_roads.v1_arterial.backup.graphml`), dynamically documented in `backend/data/geospatial_manifest.json`.
- **Known Scientific & Operational Limitations**:
  - **Weather & Tide Sources**: Open-Meteo Weather API yields gridded NWP model output (~11 km cell); Open-Meteo Marine API yields coarse coastal sea-level proxy—not real-time IMD Colaba/Santacruz rain gauges or Mumbai Port Trust Apollo Bunder tide gauges.
  - **Offline Fallback**: `backend/data/monsoon_fallback_snapshot.json` is an explicit synthetic heavy-monsoon baseline (`sourceObservationTimestamp: null`), never misrepresented as live observation. Future or unparseable timestamps set `timestampValid = false` and `status = 'invalid_timestamp'`.
  - **Drainage & Land Cover**: Local underground stormwater drain capacities, pump operational uptime, and high-resolution LULC rasters are absent (`drainage_capacity_known = false`); `hand_proxy_m` and `imperviousness_proxy_pct` are DEM/highway-density proxies.

---

## 4. Separation of Status Domains & Simulated Evidence

| Concept | Field(s) | Allowed Values | Rules |
| --- | --- | --- | --- |
| Weather/Tide Freshness | `provenance.status` | `live`, `cached`, `stale`, `simulated`, `offline`, `invalid_timestamp` | Future/malformed timestamps mark `invalid_timestamp`. |
| Observation Truth | `evidenceStatus` | `predicted_risk`, `reported`, `corroborated`, `verified`, `rejected` | Single submission -> `reported`; distinct-ID/clientReportId proximity match -> `corroborated`; simulated sensors never mutate this field. |
| Hazard Resolution | `operationalStatus` | `active`, `resolved` | Operator resolving a cleared corridor sets `operationalStatus = 'resolved'` without erasing verified evidence truth. |
| Demo Sensors | `isSimulated`, `isSimulatedCorrelation` | `true` / `false` | `SIMULATED_SCENARIO_CORRELATION` overlays appear visibly tagged and disappear on `DELETE /api/sensors`; ignored when `allow_simulated=False` in live routes. |
| Dispatch Incidents | `incident.status` | `new`, `reviewing`, `acknowledged`, `assigned`, `in_progress`, `resolved`, `rejected` | Persisted state transitions with append-only `statusHistory` + `operator_audit_log`. |

---

## 5. Mathematically Admissible & Consistent A\* Routing

In `backend/app/services/routing.py`:

- Every road segment computes free-flow baseline traversal time `base_t = length_m / (base_speed_mps * MAX_EDGE_SPEED_MULT)` with **`MAX_EDGE_SPEED_MULT = 1.40`** (`>=` the maximum arterial speed multiplier `1.35`).
- The heuristic lower bound `h(u, target) = utm_distance(u, target) / (50.0 / 3.6 * MAX_EDGE_SPEED_MULT)` satisfies both **admissibility** (`h(u) <= true_cost(u, target)`) and **monotonic consistency** (`h(u) <= edge_weight(u, v) + h(v)`) across every directed edge `(u, v)` for both `shortest` and `safe` routes, guaranteeing optimality equivalent to Dijkstra's algorithm.
- `effectiveExposureCost` (penalised impedance for impassable/flooded corridors) is cleanly separated from bounded `riskScore` (`0–100`), preventing `riskScore` overflow.
- Out-of-coverage coordinates (`> 2500 m` from the Mumbai road network) fail explicitly with HTTP `400`.

---

## 6. Security, Privacy & Database Hardening

- **Operator Auth (`backend/app/services/security.py`, `emergency.py`)**:
  - `POST /api/auth/operator-login` is IP-rate-limited (`AUTH_RATE_LIMIT_PER_MIN=10`), validates `OPERATOR_PASSCODE` with `hmac.compare_digest`, records non-secret auth audit events (`operator_login_succeeded`, `operator_login_failed`, `operator_logout`), and sets an `HttpOnly` HMAC-SHA256 signed cookie (`fg_operator_session`, `SameSite=None; Secure` for cross-site HTTPS production and `SameSite=Lax` for local HTTP development).
  - *Cross-origin browser caveat*: Privacy shields blocking third-party cookies across separate origins (`vercel.app` -> `onrender.com`) can reject `SameSite=None; Secure` cookies unless same-site custom domain routing (e.g. `app.<domain>` + `api.<domain>`) or permissive site settings are used.
  - No fallback demo passcode exists in web, mobile, scripts, or default `Settings`.
  - When `APP_ENV=production` and either `OPERATOR_PASSCODE` or `OPERATOR_SESSION_SECRET` is unset, operator login and protected endpoints fail closed (`HTTP 503`).
  - Mutating cookie-authenticated requests enforce `Origin`/`Referer` matching against `CORS_ALLOWED_ORIGINS` (or explicit `X-CSRF-Protection: 1` for non-browser programmatic calls).
- **Citizen Privacy, Tracking Receipts & Upvote Anti-Abuse (`reports.py`, `supabase_db.py`)**:
  - PII fields (`reporterName`, `contactNumber`, client IPs) are absent from API payloads and database schemas.
  - Anonymous report tracking requires server-signed HMAC-SHA256 `trackingToken` receipts (`GET /api/reports/track?tokens=...`); raw `?ids=` enumeration is rejected with `HTTP 403`.
  - Anonymous `I can confirm` upvotes use a signed `HttpOnly` `fg_device_token` cookie, reject self-confirmation (`HTTP 403`), enforce Postgres unique `(report_id, voter_hash)` pairs (`HTTP 409`), rate-limit bursts (`HTTP 429`), and update counts atomically via `confirm_flood_report_atomic(...)`. Note: anonymous browser/cookie device tokens remain clearable if a user resets cookies/browsers; full identity enforcement requires user accounts.
  - Uploaded JPEG (`APP1–APP15` EXIF/XMP/IPTC segments) and PNG (`eXIf`, `tEXt`, `zTXt`, `iTXt`, `tIME`) ancillary metadata are stripped in-memory (`sanitize_uploaded_image_base64`).
- **Rate Limiting & Proxies**:
  - In-memory sliding-window limiter assumes **`EXPECTED_WORKERS=1`** (logged clearly on startup; a multi-worker deployment must swap in Redis/external rate limiting).
  - `X-Forwarded-For` is honoured only when `request.client.host` matches an exact IP or CIDR subnet configured in `TRUSTED_PROXIES` (set explicitly to your Render ingress subnet in production; never wildcarded to `0.0.0.0/0`). Automation rate limiting (`N8N_RATE_LIMIT_PER_MIN`) is kept independent from human operator/report limits.
- **PostgreSQL / Supabase Hardening (`001_research_alignment_hardening.sql` & `002_verification_hardening.sql`)**:
  - `SUPABASE_SERVICE_ROLE_KEY` is used exclusively by the backend (`service_role` bypasses RLS by design, so all authorization is enforced in FastAPI dependencies).
  - Direct `SELECT`/`INSERT`/`UPDATE`/`DELETE` on raw `flood_reports`, `report_confirmations`, `simulated_sensors`, `incidents`, and `operator_audit_log` are revoked from `anon` and `authenticated`; public callers read via sanitised `security_barrier` views (`public_flood_reports_view`, `public_simulated_sensors_view`, `public_incidents_view`).
  - `depth_unknown boolean` explicitly distinguishes omitted estimates (`reported_depth_cm IS NULL`) from genuine `0.0 cm` observations (`depth_unknown = false`).
  - Atomic report transitions run via Postgres RPC `transition_flood_report_atomic(...)`, failing closed (`HTTP 503`) if Postgres persistence fails during operator mutations in production.
  - `incident_outcomes` uses nullable `ON DELETE SET NULL` foreign keys so cleanup preserves historical evaluation integrity.

---

## 7. Mobile Offline Queue Workflow & Physical Validation

- `mobile/src/lib/offlineQueueCore.mjs` (wrapped by `offlineCache.ts`):
  - Enqueues citizen reports under deterministic UUID `clientReportId`.
  - Survives app restart via `AsyncStorage`.
  - Uses an in-flight mutex (`activeSyncPromise`) preventing concurrent duplicate flushes.
  - Computes bounded exponential backoff (`computeBackoffMs`) on network/server failure, skips items before `nextRetryAtMs` during auto-sync, allows manual override (`{ force: true }`), removes queue items **only** on server confirmation (`report.id` or `HTTP 409`), and logs reconciled `{ clientReportId, serverId, evidenceStatus, operationalStatus }` records.
  - `mobile/App.tsx` triggers sync on mount, offline toggle exit, `AppState` foreground return, and 30-second periodic intervals.

### Manual Device / Network Toggle Verification Checklist
1. Toggle `OFFLINE DEMO` in the mobile header (or disable device Wi-Fi/Cellular).
2. Submit a hazard report in **Report Hazard** -> verify `Pending Offline Queue (1)` banner displays the truncated `clientReportId`.
3. Force-close and reopen the app -> confirm the queued report reloads from persistent storage.
4. Restore connectivity / toggle back to `LIVE` -> verify automatic background sync removes the queue entry once the backend confirms `id` and `evidenceStatus: "reported"`.

- **Weather & Marine Resilience & Persistent Caching (`backend/app/services/weather_tide.py`, Migration `004_weather_snapshots.sql`)**:
  - Open-Meteo Forecast and Marine APIs execute independently (`weather_timeout_seconds = 8.0`, `marine_timeout_seconds = 8.0`, bounded retries) so a Marine outage never drops rainfall and vice versa.
  - Normalized last-known-good snapshots persist to PostgreSQL `weather_snapshots` (service-role only, throttled every `300s`) so Render restarts recover `CACHED` (`<= 15m`) or `STALE` (`<= 6h`) state instead of reverting to synthetic heavy-monsoon numbers. When neither live nor recent LKG data exists, status returns `UNAVAILABLE` with `null` numeric fields; `monsoon_fallback_snapshot.json` is strictly confined to explicit `SIMULATED / DEMO` mode (`offline_mode=true`).
  - Raw Open-Meteo `seaLevelMslM` is preserved alongside the provisional `+2.55 m` Mumbai Chart Datum context proxy (`datumProvisional = true`).

- **Closure & Incident-Aware Safe Routing (`backend/app/services/verification.py`, `routing.py`)**:
  - Verified `road_closure` reports, severe verified subway floods, and active verified blocking `incidents` snap surgically onto nearest `EPSG:32643` edge polylines (`<= 220 m`, protecting elevated `bridge_deck` lanes from ground/subway bleed) and are hard-excluded (`is_hard_blocked`) from safe routing.
  - Unverified (`reported`) and `corroborated` reports add warnings and conservative exposure adjustments without acting as confirmed closures. Resolving a report or incident clears the exclusion.
  - When no safe unblocked path exists, `safeRoute` returns `null` with `"No safe route found with currently available road information."`, never silently reintroducing closed segments.

- **n8n External Automation Readiness (`backend/app/services/automation.py`, Migration `005_automation_outbox.sql`)**:
  - Optional durable, idempotent `automation_outbox` (`event_key` unique constraint) with isolated `N8N_SERVICE_TOKEN` auth (`require_automation_service`) and non-blocking event enqueueing (`docs/N8N_INTEGRATION_GUIDE.md`). No Tavily, Ollama, or auto-verification exists.

---

## 8. Reproducible Verification Commands

```powershell
# 1. Geospatial enrichment verification
d:\floodguard-mumbai\backend\.venv\Scripts\python.exe scripts/enrich_mumbai_features.py

# 2. Backend unit, routing, persistence, security & resilience suite
Set-Location d:\floodguard-mumbai\backend
& "d:\floodguard-mumbai\backend\.venv\Scripts\python.exe" -m pytest -v

# 3. Web typecheck, lint, and two consecutive clean production builds
Set-Location d:\floodguard-mumbai\web
npm run typecheck
npm run lint
npm run build
npm run build

# 4. Mobile typecheck and offline queue unit tests
Set-Location d:\floodguard-mumbai\mobile
npm run typecheck
npm test
```
