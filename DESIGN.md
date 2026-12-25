# TeleAnchor Design System

TeleAnchor uses a strict, native-mobile utility design system modeled after clean messaging apps (Telegram / WhatsApp). Every visual decision is locked numerically in [public/tokens.css](public/tokens.css) and enforced by 5 primitives in [public/primitives.css](public/primitives.css) and [public/ui.js](public/ui.js).

## 1. Color System

Light-first default with optional dark mode via `[data-theme="dark"]` on `<html>` (persisted in `localStorage` under `ta_theme`).

| Token | Light | Dark | Usage |
| --- | --- | --- | --- |
| `--bg-canvas` | `#F7F8FA` | `#0E1116` | Page background |
| `--bg-surface` | `#FFFFFF` | `#161B22` | Grouped list surfaces, OTP hero surface, sheets |
| `--bg-subtle` | `#F0F2F5` | `#1F2630` | Segmented tracks, digit cells, soft hover states |
| `--border-hairline` | `#E5E7EB` | `#262C36` | Single `1px` structural divider |
| `--text-primary` | `#111827` | `#F3F4F6` | Titles, values, OTP digits |
| `--text-secondary` | `#6B7280` | `#9CA3AF` | Metadata, hints, inactive controls |
| `--accent` | `#0088CC` | `#2AABEE` | Primary buttons, active tab/switcher, focus ring |
| `--accent-hover` | `#0077B3` | `#1E9AD9` | Primary hover/active |
| `--accent-soft` | `#E8F5FC` | `rgba(42, 171, 238, 0.14)` | Soft highlight backgrounds |
| `--status-ok` | `#16A34A` | `#22C55E` | Active session, copied confirmation |
| `--status-warn` | `#D97706` | `#F59E0B` | DB key notice, expiring quota |
| `--status-danger` | `#DC2626` | `#EF4444` | Expired session, revoke, kill-switch |

## 2. Typography

| Role | Stack |
| --- | --- |
| English (`dir="ltr"`) | `'Plus Jakarta Sans', system-ui, sans-serif` |
| Persian (`dir="rtl"`) | `'Vazirmatn', system-ui, sans-serif` |
| Monospace (OTP, keys, hashes, timestamps) | `'JetBrains Mono', ui-monospace, monospace` (`tabular-nums`) |

No blocking external font CDN requests are required; system stacks render immediately on restricted/offline networks, and locally installed fonts are picked up automatically.

## 3. Geometry & Elevation

Strict 2-radius system only:
- `--radius-md: 10px` — inputs, buttons, badges, OTP digit boxes
- `--radius-lg: 14px` — grouped list sections, OTP container, sheets/modals

Elevation: single hairline border `1px solid var(--border-hairline)`. Zero drop-shadow clutter and zero glassmorphism.

## 4. Strict Ban List

- Zero `linear-gradient` / `radial-gradient` / `bg-gradient-*`
- Zero `backdrop-filter` / `backdrop-blur`
- Zero `animate-pulse` / `animate-ping` (static `8px` status dots only)
- Zero emojis as UI icons (consistent `1.75px` stroke inline SVG icons only)
- Zero nested card-inside-card containers (use flat `.list-group` + hairline `.list-row`)
- Zero verbose marketing subtitles, `01. / 02.` numbering, or wide-tracked uppercase eyebrow labels
- Zero off-token hardcoded hex colors outside `public/tokens.css`

## 5. Five Core Primitives

1. **Button** (`.btn` — `primary`, `secondary`, `ghost`, `danger`, `active: scale(0.98)`, inline loading spinner)
2. **Input** (`.field`, `.input` — `44px` height, clear label, inline `.field-error`)
3. **ListRow** (`.list-group`, `.list-row` — leading icon/avatar, primary/secondary text, trailing action/chevron)
4. **Sheet / Modal** (`.sheet-backdrop`, `.sheet` — bottom sheet on `<= 640px`, centered dialog on desktop)
5. **Toast** (`.toast` — compact bottom feedback pill)

## 6. Signature Patterns

- **5-Box OTP Card:** 5 distinct monospace boxes (`dir="ltr"`, `tabular-nums`), skeleton shimmer-free loading pulse blocks (opacity swap via clean subtle fade, no `animate-pulse` utility), freshness progress bar, live age counter, morphing Copy button (switches icon + text to checkmark/`Copied` for 2s).
- **Progressive Multi-Account Switcher:** Hidden entirely when only 1 account exists; horizontally scrollable pill switcher when 2+ accounts exist.
- **RTL/LTR Integrity:** All spacing uses logical properties (`margin-inline`, `padding-inline`, `inset-inline-start`). Codes, phone numbers, hashes, and access keys always carry `dir="ltr"`.
