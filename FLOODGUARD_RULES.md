FLOODGUARD RULES (read this before every task)

GIT: Do not switch or create branches. Do not commit, push, reset, rebase, stash or clean. Preserve uncommitted changes.

SCOPE: Citizen Portal first. Do not touch Supabase RLS, DB schema, auth or middleware, risk calculations or thresholds, the road graph, report API payloads, or offline queue and idempotency. Do not build the Admin Pump Allocator. Do not change Admin or Dispatch navigation, routes, tab IDs or URLs.
Backend changes allowed ONLY: (a) new read-only weather and history endpoints, (b) adding PUT to CORS allow_methods if missing, (c) accepting the "partial" dataFreshness value on incident promotion only if no DB constraint blocks it, otherwise normalise in the frontend. Anything else: stop and ask.

CONTENT RULES: No purple or violet. No gradients. No pill-shaped or fully rounded buttons, tabs or badges (use rounded-md, 6px). No emoji (use lucide-react icons). No em dashes in any user-facing string, metadata, alt text or aria-label (use colon, comma, period or hyphen; ranges as "25 to 30 cm"). No fake reviews, counters, user counts or invented stats. No vague hero text. No AI stock photos, no AI-slop copy. No cursor effects, parallax, scroll-triggered reveals or looping decorative animation. No placeholder text (lorem, coming soon, TODO, example@). No "Made with AI", v0 or builder badges. Never call a route, road or hospital "safe". Allowed wording: "modelled elevated-risk corridor", "lower estimated exposure candidate", "graph-based hospital approach screening", "RECOMMENDED, SIMULATED". Never claim live bed availability, dispatch, or official BMC/IMD authority.

DATA INTEGRITY: Never hardcode weather, rainfall, tide, depth, ETA, counts or risk in the UI. No Math.random for data. Never substitute simulated data for live data silently. Every metric has one provenance badge: LIVE, CACHED, HISTORICAL, OFFLINE BASELINE, SIMULATED DEMO or UNAVAILABLE. Reuse the existing freshness vocabulary. Unknown stays unknown, unavailable is never shown as 0. A citizen report is not verified by confirmations.

NO RAW IDS IN UI: All internal keys go through one label registry (web/src/lib/labels.ts) mapping key to human label. Unknown keys fall back to humanised sentence case.

DESIGN TOKENS (one central token file, light and dark):
Brand: Deep Navy #101F33, Secondary Navy #173B52, Elevated Navy #203D55, Primary Teal #087F8C, Secondary Teal #0B9298, Teal Highlight #24A99B, Soft Teal #DDF3EF.
Neutral: Background #F3F6F8, Card #FFFFFF, Secondary Surface #EAF0F4, Border #DCE4EA, Text #172B3A, Secondary Text #647789, Muted #8998A5.
Semantic: Success #16845B, Warning #B66A13, Danger #C44747, Information #276C9B (each with a light tint).
Teal = brand and primary actions. Amber = warnings only. Red = critical only. Green = confirmed success only. Blue = information and simulated.
Contrast: check WCAG AA for every text/background pair. Muted #8998A5 fails on white (non-essential text only). Define darker text-on-tint variants for warning and danger badges. Never use colour alone for status.

UI: One card level, no card inside a card. Min touch target 44px. Respect prefers-reduced-motion. Motion 150 to 250ms. Honest empty, loading, error and unavailable states.

VERIFY every step: npm --prefix web run typecheck ; npm --prefix web run build ; relevant backend tests. Report real output only. If not verified, say "not verified".
