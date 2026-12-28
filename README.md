# Ailem — home textiles store (www.ailem.uz)

Ailem sells home textiles (bedsheets, pillow cases, towels, tablecloths…) in Uzbekistan.

- **Website** for customers: www.ailem.uz — desktop and mobile browsers, Uzbek (Latin), prices in UZS.
- **Admin panel**: www.ailem.uz/admin — catalog, categories, orders, refunds, customers, bonuses, reviews,
  delivery rates and pickup points, banners, support chat, audit log.
- **Telegram** (`@ailemuzbot`) is used only for customer login (OpenID Connect), order notifications
  and the support chat. Ailem is **not** a Telegram Mini App any more.
- Planned: a Flutter customer app and a Flutter POS app for cashiers, using the same Supabase backend and
  server API. The old web cashier screen (`src/components/cashier/`) is switched off.

## Stack

- Next.js 16 (App Router), React 19, plain JavaScript, Tailwind CSS
- Supabase: PostgreSQL (RLS on all tables, SECURITY DEFINER functions for admin writes), Storage, Auth (admins)
- Payments: Payme (active); Click is disabled
- Hosting: Hetzner VM, Docker + Caddy; deploy = push to `main` (GitHub Actions builds the image and deploys)
- Tests: Vitest

## Run locally

Use Node.js 22, the version used by the Docker image and CI.

```bash
npm ci
npm run dev        # next dev
npm test           # Vitest
npm run build      # production build
```

Environment variables are listed in `CLAUDE.md` (client-side `NEXT_PUBLIC_*`, server-only
`SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OIDC_CLIENT_ID`, `TELEGRAM_OIDC_CLIENT_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, Payme keys).
Never put server-only values in `NEXT_PUBLIC_*` variables.

## Where things are

| Path | What |
|---|---|
| `app/(shop)/` | customer pages (catalog, product, cart, checkout, payment, orders, account…) |
| `app/admin/` | admin panel entry (`src/components/pages/DesktopAdminPanel.jsx`, sections in `src/components/admin/sections/`) |
| `app/api/` | server routes: orders and pricing, Payme / Click webhooks, Telegram login, support chat, admin helpers |
| `src/services/api.js` | data access for the browser (Supabase queries and admin RPCs) |
| `src/lib/` | server-side helpers (order pricing, Supabase server client, …) |
| `supabase-migrations/` | SQL migrations — run in the Supabase SQL Editor, in the order a release describes |
| `supabase-tests/` | database tests and local-stand checks |
| `deploy/` | server setup and release runbooks (`deploy/README.md`) |
| `docs/archive/` | historical documents (Vite / Telegram Mini App era) — do not follow |

Project rules and architecture notes for contributors and coding agents: `CLAUDE.md` (same content in `AGENTS.md`).
