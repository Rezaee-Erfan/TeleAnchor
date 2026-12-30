# TeleAnchor

**TeleAnchor — Self-hosted Cloudflare Workers anchor session & OTP-only relay for Telegram.**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Rezaee-Erfan/TeleAnchor)

**Fastest mobile install (no GitHub fork needed):** Open the [TeleAnchor Installer](https://teleanchor-installer.rezaee-e2002.workers.dev/) to deploy the single-file release straight into your Cloudflare account.

TeleAnchor keeps one or more Telegram MTProto sessions securely inside your own Cloudflare account (D1 + Web Crypto `AES-256-GCM`) and exposes **strictly 5- or 6-digit login codes** from Telegram Service Notifications (`777000`) — zero chats, zero media, zero messages.

---

## Key Features

- **Multi-Account Support:** Link multiple Telegram accounts via imported MTKruto session strings or direct phone login (with optional per-account `API_ID` / `API_HASH` overrides).
- **Scoped Team OTP Relay:** Issue revocable, expiring, quota-limited access keys (`OTP-XXXX-XXXX-XXXX`) assigned to **1 or more** specific Telegram accounts. Members only see their assigned account aliases and `{ code, receivedAt, ageSeconds }`.
- **Zero-CLI Mobile Setup:** Tap **Deploy to Cloudflare**, open the Worker URL, and finish the 3-step Setup Wizard. Tables and v1 → v2 migrations run automatically via `ensureSchema()`.
- **Emergency Kill-Switch:** View active Telegram devices per account and terminate unauthorized sessions (or all other devices) in one tap.
- **Per-Account Keep-Alive Cron:** Every 3 days, the Worker pings each active account sequentially with isolated error handling.
- **Native-App Bilingual UI (EN LTR / FA RTL):** Light-first design system with dark mode toggle, 5-box tabular OTP display, freshness bar, skeleton loading, and morphing copy feedback. See [DESIGN.md](DESIGN.md).

---

## Mobile Quick Start

1. Deploy using the [TeleAnchor Installer](https://teleanchor-installer.rezaee-e2002.workers.dev/) (recommended, no GitHub fork required) or tap **Deploy to Cloudflare** above and approve repository creation & D1 provisioning.
2. Open your deployed `https://<your-worker>.workers.dev` URL.
3. Complete the 3-step Setup Wizard:
   - Set an Owner password (10+ characters).
   - Enter your global `API_ID` and `API_HASH` from `my.telegram.org`.
   - Link your primary account using either a local session string (`node scripts/generate-session.ts`) or direct phone login.
4. Setup is permanently locked (`403`) once finished. Open `/` and enter either:
   - Your **Owner password** → opens the Owner Dashboard (`OTP`, `Accounts`, `Team`, `Logs`, `Settings`)
   - A **Member access key** (`OTP-XXXX-XXXX-XXXX`) → opens the minimal OTP Portal

> **New Telegram sessions (24–48h warm-up):** Newly created sessions need 24–48 hours before login codes work reliably—do **not** log out of your primary device until you pass a real test login with a TeleAnchor code. Imported older sessions skip this wait based on Telegram's real `date_created`.
> **Different code than your phone?** That is normal—Telegram generates a unique valid login code for each active session.

---

## Security Boundary

TeleAnchor is **not** a Telegram client. There are zero endpoints or functions to list chats, read conversations, download media, or send messages.

| Layer | Implementation |
| --- | --- |
| Owner Password | `PBKDF2-SHA256` (100k iterations, random salt, constant-time compare) |
| Sessions & Cookies | `HMAC-SHA256` signed `HttpOnly`, `Secure`, `SameSite=Strict` cookies |
| Credentials & Sessions | `AES-256-GCM` with `env.MASTER_SECRET` or auto-generated D1 fallback key |
| Member Keys | `SHA-256` hash stored only; one-tap `#key=...` share link stays client-side |
| Rate Limits & Cooldowns | Per-IP / per-member D1 limits + 15s encrypted OTP cache per `account_id` |

---

## Architecture

```text
├── DESIGN.md                  # Locked design tokens, ban list, and 5 UI primitives
├── migrations/
│   ├── 0001_init.sql               # Base D1 schema
│   ├── 0002_multi_account.sql      # Multi-account tables + audit_logs columns
│   └── 0003_session_created_at.sql # Real Telegram session age column
├── public/                         # Workers Static Assets
│   ├── tokens.css                  # Light/dark tokens, typography, 2-radius geometry
│   ├── primitives.css              # Button, Input, ListRow, Sheet, Toast, 5/6-box OTP
│   ├── ui.js                       # Lucide-style SVG icons, theme toggle, primitives
│   ├── i18n.js / common.js         # EN/FA localization + API helpers
│   ├── index.html                  # Unified single-page login, Member Portal & Owner Dashboard
│   ├── portal.js / owner.js        # Member OTP view & multi-account Owner Dashboard
│   └── setup.html / setup.js       # One-time 3-step Setup Wizard
├── scripts/
│   └── generate-session.ts    # Optional local MTKruto auth string generator
├── src/
│   ├── index.ts               # Hono entrypoint, page guards, multi-account Cron
│   ├── types.ts               # Shared interfaces
│   ├── middleware/security.ts # Headers, CSP, auto-schema, RBAC guards
│   ├── routes/
│   │   ├── setup.ts           # First-run setup API (locked after init)
│   │   ├── portal.ts          # Scoped member API (/api/member/* + /api/portal/*)
│   │   └── owner.ts           # Multi-account owner API
│   └── services/
│       ├── crypto.ts          # Web Crypto primitives
│       ├── db.ts              # D1 queries, ensureSchema(), v1->v2 auto-migration
│       ├── otp-parser.ts      # Strict 777000 5-digit OTP extractor (EN/FA/localized)
│       ├── otp-relay.ts       # Per-account 15s encrypted OTP cache
│       ├── rate-limit.ts      # D1-backed rate limiter
│       └── telegram.ts        # Stateless on-demand @mtkruto/browser WebSocket service
├── tests/                     # crypto, otp-parser, and multi-account tests
└── wrangler.jsonc             # Workers, D1, Assets, Cron config
```

---

## Development & Verification

```bash
npm install
npm run typecheck      # tsc --noEmit
npm test               # node --test tests/*.test.ts
npm run build          # tsc --noEmit && wrangler deploy --dry-run
npm run build:release  # Single-file dist/teleanchor-worker.mjs with inlined UI
npm run dev            # Local Workers dev server
```

---

## Releasing a New Version

Releases are built and published **locally** with zero GitHub Actions jobs or runners. Running `npm run release` type-checks, runs all tests, builds `dist/teleanchor-worker.mjs` and `dist/teleanchor-worker.mjs.sha256`, pushes the tag, and uploads both assets directly to GitHub Releases via the REST API (when `GITHUB_TOKEN` / `GH_TOKEN` is set). The [TeleAnchor Installer](https://teleanchor-installer.rezaee-e2002.workers.dev/) pulls `teleanchor-worker.mjs` directly from the latest GitHub Release.

```bash
# Optional: set a fine-grained PAT with Contents: Read and write for automatic upload
$env:GITHUB_TOKEN = "github_pat_..."
npm run release -- v2.0.6
```

Without `GITHUB_TOKEN`, the script still builds and verifies both files in `dist/` and prints the direct GitHub URL to drag-and-drop them onto the release in a few seconds.

---

## Disclaimer

Self-host only in your own Cloudflare account for Telegram accounts you own or are authorized to manage. Never share your Owner password, `MASTER_SECRET`, or session strings.
