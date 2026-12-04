# FloodGuard Mumbai — Operator Authentication & Session Persistence Report

## 1. Exact Cause of the Recurring Emergency Login Problem

1. **Failing 403 Endpoint:** `GET /api/audit-log?limit=60` (protected by `require_civic_operator`).
2. **Root Cause:** `EmergencyWorkspace.tsx` previously called `fetchAuditLog(60)` inside its main `Promise.all([...])` data-loading effect and treated `err.status === 401 || err.status === 403` identically by calling `setAuthenticated(false)`. When an `emergency_operator` signed in, `GET /api/audit-log?limit=60` rightly returned `403 Forbidden`, which immediately logged the valid Emergency operator out and returned them to the sign-in screen.
3. **Fix:** Removed `fetchAuditLog` from `EmergencyWorkspace.tsx` and separated `HTTP 401` (clears session) from `HTTP 403` (displays access-denied error without clearing the valid session) in both `EmergencyWorkspace.tsx` and `CivicWorkspace.tsx`.

## 2. Cookie & Cross-Domain Deployment Architecture

- Operator sessions use server-issued `HttpOnly` cookies (`fg_operator_session`) with `Secure` in production, `SameSite=None` for cross-origin Vercel ↔ Render requests, `credentials: 'include'` on `fetch`, and explicit CORS `allow_origins` + `allow_credentials=True`.
- **Recommendation for strict third-party cookie blockers (Brave Shields / Safari ITP):** Route `/api/*` through a same-origin Next.js/Vercel reverse proxy so `Set-Cookie` and `Cookie` headers operate first-party.

## 3. Civic & Emergency Session Isolation

- `civic_operator` and `emergency_operator` are issued separate signed session tokens scoped to their workspace.
- `GET /api/auth/operator-session?workspace=civic|emergency` validates the exact role.
- Backend routes enforce `require_civic_operator`, `require_emergency_operator`, or `require_operator` (for shared incident triage only).

## 4. UI Changes

- Updated `web/src/components/operator/OperatorShell.tsx` to remove the visible `Exp HH:MM` session-expiration timestamp from the sidebar session card, replacing it with `Authenticated Session`, `Civic Operations` / `Emergency Operations`, and `Session active`.
