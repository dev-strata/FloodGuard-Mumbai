# FloodGuard Mumbai — Complete User Guide

## 1. Landing Page (`/`)
- **What it does:** Introduces FloodGuard Mumbai, shows a Monsoon & Tide Snapshot, and links to Citizen, Emergency, and Civic workspaces.
- **Data provenance:** Telemetry reflects live or cached backend snapshots; it is not an official BMC or IMD warning feed.

## 2. Citizen Portal (`/citizen`)
- **Authentication:** Requires Supabase email/password sign-in (`/auth?mode=signin|signup`). Sessions persist across browser refresh and Back/Forward navigation.
- **Home (`?tab=home`):** Displays neighbourhood heuristic risk index (0–100, not a flood probability), weather/tide freshness, quick actions, interactive flood map, nearby observations, and personal report tracking.
- **Travel (`?tab=travel`):** Compares candidate arterial routes using heuristic vehicle screening profiles. Does not guarantee physical road passability.
- **Community (`?tab=community`):** Search and filter anonymous citizen observations (`All`, `Verified`, `Corroborated`, `Reported`, `My Ward`).
- **Alerts (`?tab=alerts`):** Distinguishes official feeds (when connected), operator-reviewed advisories, model forecasts, and personal report updates.
- **Help (`?tab=help`):** Clickable `1916`, `112`, `108`, and `1077` helplines, monsoon safety essentials, searchable hospital reference directory, and display text-size controls.
- **Report Waterlogging:** 3-step progressive flow (Location & Condition → Optional Water Depth defaulting to `depth_unknown` → Notes & Optional Photo).

## 3. Emergency Operations (`/dispatch`)
- **Access:** Restricted to `emergency_operator` via HttpOnly session cookie.
- **Sections:** Overview KPIs, Master-Detail Incident Queue, 3-column Hospital Approach Screening (`Facilities`), Route Analysis, Situation Map, and Activity Log.

## 4. Civic Operations (`/admin`)
- **Access:** Restricted to `civic_operator` via HttpOnly session cookie.
- **Sections:** City Overview (with `Promote Triage`), Triage & Verification (with quarantined Simulated Sensor Testbed), Action Plans, What-If Simulation Lab, Flood Memory (2019–2024 historical references), and Audit & Access.

## 5. Mobile App (`mobile/`)
- **Citizen Auth & Offline Queue:** Uses Supabase Auth persisted in `expo-secure-store`, attaches Bearer tokens with single-retry `401` refresh, and queues offline reports locally for sync on reconnection.
