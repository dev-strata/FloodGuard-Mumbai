# FloodGuard Mumbai — Existing-Infrastructure Integration & n8n Guide

FloodGuard Mumbai operates completely independently without n8n. When connecting your existing **Supabase**, **Render**, **Vercel**, and **n8n** accounts, follow this exact verified integration guide.

> [!IMPORTANT]
> - **Human-in-the-loop safety**: External automation MUST NEVER auto-verify citizen reports (`evidenceStatus = 'verified'`), fabricate water depths, trigger municipal pumps/gates, or claim 108 EMS dispatch.
> - **Credential isolation**: Never reuse `OPERATOR_PASSCODE` for automation. Generate an independent `N8N_SERVICE_TOKEN` and keep it strictly in Render backend env vars and n8n Credentials (never in `web/` or `mobile/`).
> - **Delivery guarantee**: At-least-once delivery with `UNIQUE (event_key)` deduplication and consumer idempotency (not exactly-once). In Supabase PostgreSQL, `AFTER INSERT OR UPDATE` triggers in Migration `005` enqueue events inside the same transaction as `public.flood_reports` and `public.incidents` writes; in local JSON fallback mode without Supabase, outbox writes are best-effort post-commit.

---

## 1. Weather Configuration Verification (Open-Meteo — No API Key Required)

- **Weather Endpoint:** `https://api.open-meteo.com/v1/forecast` (city reference grid: `MUMBAI_LAT=19.0760`, `MUMBAI_LNG=72.8777`).
- **Marine Endpoint:** `https://marine-api.open-meteo.com/v1/marine` (coastal sea-level grid: `MUMBAI_COAST_LAT=18.9600`, `MUMBAI_COAST_LNG=72.7900`).
- **API Keys:** **None required.** Do **not** configure a `WEATHER_API_KEY`.
- **Independent Provider Requests:** Weather and Marine run concurrently in independent `httpx.AsyncClient` calls (`weather_tide.py`) with separate timeouts, bounded retries (`retries=2`), per-provider `asyncio.Lock` single-flight coalescing, and monotonic timestamp ordering. One provider outage preserves the other provider's valid data (`partial` provenance status).
- **Model-Derived Labelling:** Payloads label telemetry as `gridded_nwp_estimate_not_station_gauge` / `gridded_coastal_msl_model_not_tide_gauge` (`CC BY 4.0`), never IMD rain gauge or Colaba harmonic tide-gauge truth.
- **Persistent Table:** Normalized live snapshots upsert into `public.weather_snapshots` (Migration `004`, keyed by `provider_key`), throttled by `WEATHER_PERSIST_MIN_INTERVAL_SECONDS` (updated only after write success).

### Weather & Core Render Environment Variables (Backend Only)

- `CACHE_TTL_SECONDS` (`900`)
- `MUMBAI_LAT` (`19.0760`), `MUMBAI_LNG` (`72.8777`)
- `MUMBAI_COAST_LAT` (`18.9600`), `MUMBAI_COAST_LNG` (`72.7900`)
- `MUMBAI_TIDE_DATUM_OFFSET_M` (`2.55`)
- `TIDAL_LOCK_THRESHOLD_M` (`4.2`)
- `WEATHER_TIMEOUT_SECONDS` (`8.0`), `MARINE_TIMEOUT_SECONDS` (`8.0`)
- `WEATHER_STALE_MAX_MINUTES` (`360`)
- `WEATHER_PERSIST_MIN_INTERVAL_SECONDS` (`300`)

---

## 2. Supabase Migration Order & Schema Verification

Execute migrations in your existing Supabase SQL Editor strictly in order (do **not** execute locally/automatically):

1. `backend/migrations/001_research_alignment_hardening.sql`
2. `backend/migrations/002_verification_hardening.sql`
3. `backend/migrations/003_production_reconciliation.sql`
4. `backend/migrations/004_weather_snapshots.sql` *(creates `public.weather_snapshots`; `service_role` SELECT/INSERT/UPDATE only)*
5. `backend/migrations/005_automation_outbox.sql` *(creates `public.automation_outbox`, `public.claim_automation_outbox_events(...)` RPC, `trg_flood_reports_outbox` on `public.flood_reports`, and `trg_flood_incidents_outbox` on `public.incidents`)*
6. `backend/migrations/006_notifications_and_push.sql` *(adds `creator_notify_hash` on `public.flood_reports`, creates `public.notifications`, `public.notification_recipients`, `public.notification_preferences`, `public.push_device_registrations`, `public.notification_deliveries`, and `public.claim_push_delivery_jobs(...)` RPC; `service_role` only)*

> **Resolved Schema Note:** The production incident table is `public.incidents` (matching `001` and `IncidentStore`). Migration `005` attaches `trg_flood_incidents_outbox` to `public.incidents` cleanly. Both `004` and `005` revoke all privileges from `public`, `anon`, and `authenticated`.

---

## 3. Importing the n8n Workflow Export

Importable workflow file:

- `n8n/workflows/floodguard_event_automation.json`

### Import Steps in n8n UI
1. Open your existing **n8n** workspace -> **Workflows** -> **Add Workflow** -> menu (`...`) -> **Import from File**.
2. Select `n8n/workflows/floodguard_event_automation.json`.
3. Leave the workflow **Inactive** (`active: false`) until credentials and notification destination are configured.

### Workflow Structure & API Routes Used
1. **Schedule Trigger** (configurable; default every `1 minute`).
2. **Claim Outbox Events** (`POST <FLOODGUARD_API_URL>/api/automation/outbox/claim` with `{"workerId": "n8n-floodguard-worker", "limit": 5, "leaseSeconds": 180}`, timeout `10000ms`) -> bounded batch of 5 with 180s lease (`<= 90s` worst-case sequential runtime vs `180s` lease prevents mid-loop expiration). Request errors/timeouts route to **Handle Claim Timeout / Error**.
3. **Has Claimed Events?** (`claimedCount > 0`) -> **Split Outbox Events** (`events`) -> **Process Each Event** (`splitInBatches`, `batchSize: 1`; `main[0]` -> **Batch Complete** after loop, `main[1]` -> **Route by Event Type** per event).
4. **Route by Event Type** (`Switch` across all 8 supported types: `report.created`, `report.confirmation_threshold`, `report.verified`, `report.transition`, `road_closure.recorded`, `incident.created`, `incident.resolved`, `weather.updated`). Unknown `eventType` routes via fallback (`main[8]`) to **Ack Dead Letter (Unsupported Type)** (`{"status": "dead_letter", "error": ...}` -> back to loop) so unsupported types are immediately marked `dead_letter` for operator review without wasting retries.
5. **Format Event Summary** (`Code` node) -> generates readable `summaryTitle`, `summaryText`, `priority`, `ward`, and metadata.
6. **Process Event Notifications** (`POST <FLOODGUARD_API_URL>/api/notifications/process-outbox-event`, `httpHeaderAuth` = `FloodGuard Automation Token`, timeout `10000ms`, `onError: continueErrorOutput`):
   - Persists idempotent notifications, recipient inbox rows, and queued Expo push delivery jobs according to FloodGuard's notification policy (`notifications` + `notification_recipients` + `notification_deliveries`).
   - **Success (`main[0]`)** -> **Ack Delivered** (`POST <FLOODGUARD_API_URL>/api/automation/outbox/{id}/ack` with `{"status": "delivered"}`) -> loops back to **Process Each Event**.
   - **Failure / Timeout (`main[1]`)** -> **Ack Retry Waiting** (`POST <FLOODGUARD_API_URL>/api/automation/outbox/{id}/ack` with `{"status": "retry_waiting", "error": "..."}`) -> loops back to **Process Each Event**.
7. **Schedule Trigger (Expo Push & Receipts)** (every `2 minutes`) -> **Dispatch Expo Push Jobs** (`POST <FLOODGUARD_API_URL>/api/notifications/push/dispatch?limit=25`) -> **Check Expo Push Receipts** (`POST <FLOODGUARD_API_URL>/api/notifications/push/check-receipts?limit=50`). Raw push tokens never leave FloodGuard backend / Supabase.

---

## 4. In-App Notification Centre & Expo Mobile Push Configuration

### Required n8n Credential & Variables
Create one **Header Auth** (`httpHeaderAuth`) credential in n8n:
- **Credential Name:** `FloodGuard Automation Token`
- **Header Name:** `X-Automation-Token`
- **Header Value:** `<exact value of Render N8N_SERVICE_TOKEN>`
Bind this credential to **Claim Outbox Events**, **Process Event Notifications**, **Ack Delivered**, **Ack Retry Waiting**, **Ack Dead Letter (Unsupported Type)**, **Dispatch Expo Push Jobs**, and **Check Expo Push Receipts**.

In n8n **Settings -> Variables** (`$vars`):
- `FLOODGUARD_API_URL`: Your existing Render backend HTTPS base URL (e.g. `https://<your-render-service>.onrender.com`, no trailing `/`).

### Mobile App Expo / EAS Push Setup (Owner Runtime Steps)
1. Install Expo native dependencies in `mobile/`:
   `cd mobile && npx expo install expo-notifications expo-device expo-constants`
2. Initialize your existing Expo/EAS project ID so `getExpoPushTokenAsync` works:
   `npx eas init` *(writes `expo.extra.eas.projectId` in `mobile/app.json`, or set `EXPO_PUBLIC_EAS_PROJECT_ID`)*
3. Configure FCM v1 service-account credentials (`google-services.json` / EAS Credentials) for Android and APNs key via EAS for iOS, then build a Development/Preview native build (`eas build --profile development`). Expo Go is not reliable for production push validation.
4. On backend Render env, optionally set `EXPO_ACCESS_TOKEN` (if Expo Enhanced Push Security is enabled) and `EXPO_EXPECTED_APP_ID=in.floodguard.mumbai`.

---

## 5. Required Render Environment Variables

Configure on your existing Render Web Service (backend only):
- `APP_ENV=production`
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `OPERATOR_PASSCODE`, `OPERATOR_SESSION_SECRET`
- `CORS_ALLOWED_ORIGINS` (your existing Vercel origin, no `*`)
- `EXPECTED_WORKERS=1`
- `TRUSTED_PROXIES` (Render proxy subnet CIDR / IP list)
- `N8N_SERVICE_TOKEN` *(independent strong random secret matching n8n Header Auth)*
- `N8N_RATE_LIMIT_PER_MIN=60`
- `OUTBOX_MAX_ATTEMPTS=5`
- `OUTBOX_LEASE_SECONDS=60`
- `EXPO_ACCESS_TOKEN` *(optional unless Enhanced Push Security is enabled in Expo dashboard)*
- `EXPO_EXPECTED_APP_ID=in.floodguard.mumbai`
- `PUSH_MAX_ATTEMPTS=5`
- `PUSH_LEASE_SECONDS=60`
- `NOTIFY_RATE_LIMIT_PER_MIN=40`
- Optional push-mode only: `N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`, `N8N_WEBHOOK_REPLAY_WINDOW_SECONDS=300`

---

## 6. Testing, Verification & Safe Shutdown Runbook

### Test One Event End-to-End
1. Ensure Render has `N8N_SERVICE_TOKEN` set and Migration `005` is applied in Supabase.
2. Submit a test citizen report on your frontend (`POST /api/reports`) -> `report.created:<id>` appears in `automation_outbox` (`status=pending`).
3. In n8n, open **FloodGuard Mumbai — Event Outbox Automation** and click **Test Workflow** (manual single run).
4. Confirm **Claim Outbox Events** returns `claimedCount >= 1`, **Format Event Summary** formats the message, your notification destination receives the single real test notification, and **Ack Delivered** returns HTTP `200` with `deliveryStatus: "delivered"`.

### Verify Acknowledgement
- **Backend Automation API (using `N8N_SERVICE_TOKEN`):**
  `GET https://<RENDER_URL>/api/automation/outbox?status=delivered&limit=20` with header `X-Automation-Token: <N8N_SERVICE_TOKEN>`.
- **Operator Governance Endpoint (requires authenticated operator session/token):**
  `GET https://<RENDER_URL>/api/admin/outbox?status=all` -> inspect `summary` counts and `deliveredAt` / `lastAttemptAt`.
- **Audit Log:** `GET https://<RENDER_URL>/api/audit-log` records `automation_delivered` under `operatorRole = "n8n_automation_service"`.

### Inspect Failed, Retry-Waiting & Dead-Letter Events
- **Retry-Waiting Queue:** `GET /api/admin/outbox?status=retry_waiting` (or `/api/automation/outbox?status=retry_waiting`) shows `attempts`, `lastError`, `lastAttemptAt`, and `nextRetryAt`.
- **Dead-Letter Queue (exhausted `>= 5` attempts):** `GET /api/admin/outbox?status=dead_letter` (or `/api/automation/outbox?status=dead_letter`). Once downstream issues are fixed, operators/n8n can requeue a specific event with `POST /api/automation/outbox/{id}/ack` body `{"status": "pending"}`.

### Disable the Workflow Safely
1. In n8n, toggle the workflow switch from **Active** to **Inactive**.
2. Core FloodGuard reporting, verification, routing, and dispatch continue working with zero impact; new events simply wait safely in `automation_outbox` (`pending`) until re-enabled (or remove `N8N_SERVICE_TOKEN` in Render to fail closed with HTTP `503` on `/api/automation/*`).
