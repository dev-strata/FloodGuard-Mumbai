# FloodGuard Mumbai — Civic Safety Design System (`DESIGN.md`)

**Lifecycle:** `PREDICT → OBSERVE → VERIFY → RESPOND → LEARN`  
**Tagline:** *"Know before you go. Report what you see. Help your community respond."*

---

## 1. Visual Identity & Colour Tokens

FloodGuard Mumbai is a public-safety utility. It avoids decorative gradients, glassmorphism, neon accents, and emoji-based UI icons.

| Token | Light Mode | Dark Mode | Usage |
| :--- | :--- | :--- | :--- |
| `--fg-canvas` | `#F4F7FA` | `#0B1220` | Application background |
| `--fg-surface` | `#FFFFFF` | `#111B2E` | Primary cards, sheets, dialogs |
| `--fg-subtle` | `#EDF2F7` | `#18243B` | Secondary panels, metric tiles |
| `--fg-border` | `rgba(15, 23, 42, 0.08)` | `rgba(148, 163, 184, 0.14)` | 1px structural dividers |
| `--fg-navy` | `#0C2334` | `#E2E8F0` | Operator shell & primary headings |
| `--fg-teal` | `#0D9488` | `#14B8A6` | Primary civic action & focus |
| `--fg-teal-hover` | `#0F766E` | `#0D9488` | Primary hover state |
| `--fg-ink` | `#0F172A` | `#F1F5F9` | Primary body copy |
| `--fg-muted` | `#475569` | `#94A3B8` | Secondary labels & disclosures |
| `--fg-amber` | `#D97706` | `#F59E0B` | Reporting, attention, moderate risk |
| `--fg-crimson` | `#DC2626` | `#EF4444` | Genuine danger / high exposure |
| `--fg-safe` | `#059669` | `#10B981` | Backend-confirmed persistence / accessible |
| `--fg-sim` | `#4F46E5` | `#818CF8` | Simulated scenario overlays |
| `--fg-unknown` | `#64748B` | `#94A3B8` | Low risk, unmeasured, or unavailable |

---

## 2. Typography

- **Headings:** `Plus Jakarta Sans` (`--font-jakarta`), tight tracking (`-0.02em`)
- **Body / UI:** `Inter` (`--font-inter`), minimum `14px` for body text, `12px` for metadata
- **Data / Telemetry / Coordinates:** `JetBrains Mono` (`--font-mono`) with `tabular-nums`

---

## 3. Spacing, Layout & Touch Targets

- **Minimum Touch Target:** `44px × 44px` (`min-h-[44px] min-w-[44px]`) on all interactive buttons, tabs, and icon controls.
- **Border Radius:** `12px` (`rounded-xl`) for controls/inputs, `16px` (`rounded-2xl`) for cards, `24px` (`rounded-3xl`) for hero panels & bottom sheets.
- **Responsive Breakpoints:** `375px` (mobile), `768px` (tablet), `1024px` (laptop), `1440px` (desktop). Zero horizontal overflow.

---

## 4. Three Independent Status Systems

Never conflate these three systems:

1. **Modelled Risk (Heuristic Index `0–100`, NOT flood probability or measured depth):**
   - `Low` (`0–24`) — Neutral grey/slate (`Low risk ≠ guaranteed safety`)
   - `Moderate-Elevated` (`25–74`) — Restrained amber
   - `High` (`75–100`) — Restrained crimson
2. **Evidence Status:**
   - `Reported` (unverified citizen observation)
   - `Corroborated` (2+ distinct reports within 600m / 90m)
   - `Operator Verified` (reviewed by civic/emergency operator)
   - `Dismissed` (`rejected`)
3. **Data Provenance:**
   - `Live`, `Cached`, `Partial`, `Stale`, `Offline`, `Simulated`

---

## 5. Animation & Motion Guidelines

- **Library:** `framer-motion` (`^14.14.0`), wrapped in `<MotionConfig reducedMotion="user">`.
- **GPU-Friendly Properties:** Animate `transform` (`y`, `scale`) and `opacity` only.
- **Button Primitive (`Button.tsx`):**
  - Variants: `primary`, `secondary`, `ghost`, `danger`, `amber`.
  - `whileHover={{ y: -2 }}`, `whileTap={{ scale: 0.96 }}` with spring transition (`stiffness: 420, damping: 28`).
  - Stable width during `loading` (`aria-busy="true"`).
  - Animated `success` checkmark **only** after genuine backend-confirmed persistence (never for local offline queue).
- **Segmented Tabs:** `layoutId` sliding pill (`SlidingTabPill`).

---

## 6. Trust & Safety Rules

1. Risk scores are heuristic screening values, not flood probability or measured depth.
2. Low risk never means safe; no reports never means dry.
3. Unknown drainage (`drainage_capacity_known = false`) is an honest information gap.
4. Never describe any route or crossing as "Safe Route" or guaranteed safe.
5. Never fabricate live sensors, BMC/IMD alerts, hospital bed capacity, or pump outcomes.
6. Offline Safe-Check prepares local SMS/WhatsApp messages without claiming zero-bandwidth delivery.
