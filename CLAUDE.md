# CLAUDE.md - Ailem Bot Project Guide

## Project Overview

**Ailem** — E-commerce platform for home textiles (Uzbekistan). A website (www.ailem.uz) for desktop and mobile browsers, with a web admin panel. It is **not** a Telegram Mini App any more: Telegram is used only for customer login (OpenID Connect), order notifications and the support chat. A Flutter customer app and a Flutter POS app (cashiers) are planned; they will use the same Supabase backend and server API.
- **Version**: 2.0.0 | **Language**: Uzbek (Latin) | **Currency**: UZS | **Domain**: www.ailem.uz
- **Platform**: Next.js 16 App Router (SSR-capable, currently force-dynamic) | **Hosting**: Hetzner (Docker, GitHub Actions CI/CD) | **DB**: Supabase (Mumbai, ap-south-1)
- **Telegram bot**: `@ailemuzbot` (login, notifications, support — not a Mini App)

## Sub-Guides (read these when working in each area)

- [src/components/pages/CLAUDE.md](src/components/pages/CLAUDE.md) — 17 customer pages, checkout/payment flow, delivery types
- [src/components/admin/CLAUDE.md](src/components/admin/CLAUDE.md) — 12 admin sections, auth, audit logging
- [src/context/CLAUDE.md](src/context/CLAUDE.md) — 7 contexts, loading phases, hooks
- [src/services/CLAUDE.md](src/services/CLAUDE.md) — API modules, Payme/Click, Telegram, webhooks
- [src/utils/CLAUDE.md](src/utils/CLAUDE.md) — utilities, variant pricing, image protection

## Tech Stack

- **Framework**: Next.js 16, React 19 (vanilla JS, no TypeScript)
- **Styling**: Tailwind CSS 3.4.3 + custom design tokens
- **Icons**: Lucide React 0.344.0
- **State**: React Context API (7 contexts — no Redux)
- **Backend**: Supabase PostgreSQL + Storage
- **Payments**: Payme (active), Click.uz (disabled in UI)
- **Other**: Quill 2 (product description editor), Vitest (tests)

## Quick Commands

```bash
npm run dev          # Start dev server (next dev)
npm run build        # Production build (next build)
npm run start        # Start production server
npm run test         # Run Vitest tests
npm run test:coverage
npm run knip         # Fail on unused files, exports and dependency issues
```

## Project Structure

```
app/                         # Next.js App Router
├── (shop)/                  # Customer-facing routes (grouped layout)
│   ├── layout.jsx           # Wraps with ClientShopLayout (header, nav, footer)
│   ├── page.jsx             # / → HomePage
│   ├── shop/page.jsx        # /shop → ShopPage
│   ├── product/[id]/page.jsx
│   ├── cart/page.jsx
│   ├── checkout/page.jsx
│   ├── payment/page.jsx
│   ├── payment/status/page.jsx
│   ├── account/page.jsx
│   ├── profile/page.jsx
│   ├── login/page.jsx
│   ├── orders/page.jsx
│   ├── orders/[id]/page.jsx
│   ├── reviews/page.jsx
│   ├── reviews/write/page.jsx
│   ├── favorites/page.jsx
│   └── referrals/page.jsx
├── admin/
│   ├── layout.jsx
│   └── page.jsx             # Admin panel (?admin=true redirects here via proxy.js)
├── api/                     # Next.js API Routes (serverless)
│   ├── auth/telegram/{start,callback}/route.js   # website sign-in
│   ├── payme-webhook/route.js
│   ├── click-webhook/route.js
│   └── support/
│       ├── webhook/route.js   # Telegram webhook → saves admin replies to DB
│       ├── messages/route.js  # GET — poll messages for session
│       └── message/route.js   # POST — send user message + forward to admin Telegram
├── globals.css
├── layout.jsx               # Root layout: fonts, metadata, Providers wrapper
├── not-found.jsx
├── robots.js                # SEO: robots.txt
└── sitemap.js               # SEO: sitemap.xml

src/
├── components/
│   ├── admin/sections/      # 12 admin sections (CLAUDE.md)
│   ├── admin/shared/        # APlusEditor, ErrorBoundary, StatCard
│   ├── pages/               # 17 customer pages (CLAUDE.md)
│   ├── product/             # ProductCard, ProductDetails, APlusContent, ReviewSection, RelatedProducts
│   ├── common/              # Carousel, CustomDropdown, CategoryFilter, TelegramChatButton, SkeletonCard, etc.
│   ├── layout/              # Header, BottomNav, Footer, CategoryNavBar, ClientShopLayout
│   ├── ErrorBoundary.jsx
│   ├── GlobalEffects.jsx    # Referral codes, pending payment recovery, image protection
│   └── Providers.jsx        # Wraps all 7 context providers + GlobalEffects
├── context/                 # 7 contexts (CLAUDE.md)
├── hooks/                   # 7 custom hooks
├── services/                # api.js, payme.js, click.js, telegram.js, etc. (CLAUDE.md)
├── utils/                   # helpers.js, variants.js, etc. (CLAUDE.md)
├── lib/
│   ├── supabase.js          # Client-side Supabase (lazy-loaded, noop proxy at build time)
│   ├── supabase-server.js   # Server-side Supabase (service role key, bypasses RLS)
│   └── data.js              # Server-side data fetching helpers

supabase-migrations/         # SQL migration files — run in Supabase SQL Editor
proxy.js                # Redirects ?admin=true → /admin
next.config.mjs              # Image domains, console removal in prod
tailwind.config.js           # Design tokens
Dockerfile                   # Production Next.js container image
docker-compose.yml           # App + Caddy on the Hetzner VM (/opt/ailem)
Caddyfile                    # Reverse proxy / TLS
.github/workflows/deploy.yml # CI/CD: build image → GHCR → SSH deploy to Hetzner
jsconfig.json                # Path alias @/* → ./
```

## Database Schema (key tables)

**users**: `id, telegram_id, name, phone, bonus_points, referral_code, referred_by, role, favorites[], cart JSONB`
**products**: `id, name, price, category_id, image, images[], stock, weight, variants JSONB, volume_pricing JSONB, a_plus_content JSONB, visible, barcode`
**orders**: `id, order_number, user_id, status, subtotal, delivery_fee, bonus_discount, bonus_points_used, total, items JSONB, delivery_info JSONB, payment_method`
**reviews**: `id, product_id, user_id, rating, comment, images[], approved, verified`
**categories**: `id, name, image, visible`
**settings**: `key, value JSONB` — banners, bonus config, inventory threshold
**audit_logs**: `id, action, entity_type, entity_id, admin_id, admin_email, old_data, new_data`
**support_messages**: `id, session_id, sender ('user'|'admin'), message, telegram_message_id, created_at`
**walk_in_customers, pickup_points, shipping_rates, stock_notifications**: supporting tables

Order status flow: `pending → approved → shipped → delivered` (or `rejected`)

## Design System

**Font**: Plus Jakarta Sans (Google Fonts, weights 400–700, loaded in `app/layout.jsx`)
**Layout**: responsive website — mobile browsers and desktop (content up to `max-w-6xl`)

```javascript
// tailwind.config.js custom colors
primary: '#111827'   // dark gray — main text
accent:  '#ed2224'   // Ailem Red — buttons, highlights
success: '#10B981'   // green
warning: '#F59E0B'   // yellow
error:   '#EF4444'   // red
```

**Component patterns**:
- Page wrapper: `className="pb-20 pt-16 bg-gray-50 min-h-screen"`
- Cards: `rounded-xl shadow-sm bg-white`
- Primary button: `bg-accent text-white rounded-xl hover:bg-red-700`
- Disabled button: `disabled:bg-gray-300 disabled:cursor-not-allowed`

## Naming Conventions

| Entity | Convention | Example |
|--------|-----------|---------|
| Pages | PascalCase + "Page" | `HomePage.jsx` |
| Components | PascalCase | `ProductCard.jsx` |
| Contexts | PascalCase + "Context" | `UserContext.jsx` |
| Hooks | camelCase + "use" | `useProducts.js` |
| Utils | camelCase | `helpers.js` |
| API modules | camelCase + "API" | `productsAPI` |
| DB fields | snake_case | `user_id`, `created_at` |
| App fields | camelCase | `userId`, `createdAt` |

API layer (`src/services/api.js`) auto-transforms between DB snake_case ↔ app camelCase.

## Environment Variables

**Client-side** (prefixed `NEXT_PUBLIC_`; baked into the image at build time from GitHub Actions secrets):
```bash
NEXT_PUBLIC_SUPABASE_URL=https://jbdzhwenzedlwbdpguyt.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
NEXT_PUBLIC_PAYME_MERCHANT_ID=...
NEXT_PUBLIC_PAYME_TEST_MODE=true
NEXT_PUBLIC_APP_URL=https://www.ailem.uz
```

**Server-side** (API routes only — no prefix):
```bash
SUPABASE_SERVICE_ROLE_KEY=...        # Bypasses RLS
TELEGRAM_OIDC_CLIENT_ID=...          # Sign-in, website and app (BotFather → Login Widget). Not the bot token
TELEGRAM_OIDC_CLIENT_SECRET=...      # Sign-in on the website. Server-only
TELEGRAM_BOT_TOKEN=...               # Server-only. Webhooks + /api/telegram/send. Never NEXT_PUBLIC_
```

No `VITE_` variables and no `import.meta.env` are used by the app any more (the project moved from Vite to Next.js). Vite remains only inside the test runner (Vitest + `@vitejs/plugin-react` in `vitest.config.js`). Some one-off scripts in `scripts/` still read `VITE_SUPABASE_*` from a local `.env`.

## Key Architectural Patterns

### Two-Phase Loading (AdminContext)
```
Phase 1: RPC get_essential_data(lightweight=true)
         → products + categories + reviews (1 DB call)
         → loading = false → customers can browse immediately
Phase 2: Parallel fetch of orders + users (background, ~1s later)
         → adminLoading = false → admin features available
```
`lightweight=true` omits `description`, `images`, `a_plus_content` — full data fetched on-demand via `productsAPI.getById()` when a ProductPage opens.

### Payment Flow (Critical — never deduct early)
```
PaymentPage:
  1. POST /api/orders: server prices the order, checks quantities against live stock (409 OUT_OF_STOCK),
     reserves bonus points (create_customer_order) and stores it (status: 'pending')
  2. Store pendingPayment in localStorage
  3. Open Payme URL
  ↓ Payme CreateTransaction (before the card is charged): stock is reserved under row locks,
    or refused with -31052 (the last unit goes to exactly one buyer)
  ↓ user completes / cancels
PaymentStatusPage:
  4. Poll order status every 3s (up to 6 times)
  5. On 'approved': clearPaidOrder() (only the paid lines) + redirect (bonus reservation is settled by the DB trigger, not the browser)
  6. On 'rejected': show failure, cart stays intact
```
**Whose cart**: `pendingPayment` names the customer who started the payment. The paid lines leave the cart only after `approved` and only while that customer is shown (`isPaidBy`, `src/utils/ownPayment.js`); if the payer is unknown, the cart stays. The record waits for the payer: nobody else is redirected to that order, and its status token serves only that customer. A record without `customerId` (from an older release) is no proof: no redirect until the server answers `access: owner` to a request without the token, and its token is never used. The payer's opened status page marks the record (`openedBy`: no more redirects); only `GlobalEffects` acts on the record: it asks the server on load and on every navigation, takes the paid lines out and removes the record once the order is no longer `pending`, or after an hour. So leaving that page early, or a late confirmation, does not keep the paid lines in the cart. The return link itself (`#t=`) works for whoever opens it.
**Rule**: Never call `clearPaidOrder()` in `PaymentPage`. Bonus points are never changed by the browser: they are reserved on the server when the order is created, spent once on payment/approval and released on reject/cancel/expiry (`supabase-migrations/add-order-bonus-reservation.sql`). Stock works the same way from Payme CreateTransaction: `orders.stock_reservation` held → consumed on payment/approval (never deducted twice) or → released (returned) on reject/cancel (`supabase-migrations/add-stock-reservation.sql`).

### Hidden Products Filter
```javascript
// ✅ Customer views — excludes hidden, handles undefined
products.filter(p => p.visible !== false)

// ✅ Admin views — show everything
products  // no filter
```
**Server side (authoritative, `supabase-migrations/restrict-hidden-products.sql`)**: RLS `products_select_visible_or_admin` and `get_essential_data()` return hidden products (`visible = false`) only to admins (`is_admin()`); `NULL` counts as visible. `/product/[id]` answers HTTP 404 for a missing or hidden product (checked in `proxy.js` with the anon key, because the shop layout streams inside `<Suspense>` and `notFound()` alone cannot set the status). `/api/orders` refuses hidden products (`PRODUCT_UNAVAILABLE`); the cart lists such lines as «Sotuvda yo'q» and blocks checkout. `AdminContext` reloads the catalog when an admin signs in/out, since the catalog depends on the session.

### Pricing

The storefront and the POS use a variant's own price when positive and fall back to the product price. The server supplies cart and checkout amounts via `POST /api/cart/quote` and applies the same rule when creating an order. Existing `volume_pricing` data stays in the database for compatibility with older releases.

### Toast Notifications
```javascript
import { useToast } from '../context/ToastContext';
const toast = useToast();
toast.success('Saqlandi!');
toast.error('Xatolik yuz berdi');
toast.warning('Diqqat!');
toast.info('Ma\'lumot');
```

### Confirmation Dialogs
```javascript
import { useConfirm } from '../context/ConfirmContext';
const confirm = useConfirm();
const ok = await confirm({ title: "O'chirish?", message: "...", type: 'danger', confirmText: "O'chirish" });
if (ok) { /* proceed */ }
```

### Audit Logging (all admin actions must be logged)
```javascript
import { logAuditAction, AUDIT_ACTIONS } from '../services/auditLog';
await logAuditAction(AUDIT_ACTIONS.UPDATE, 'product', productId, oldData, newData);
```

### Image Protection (long-press / right-click save)
```javascript
// ❌ Mobile browsers offer «save image» on long-press of an <img>
<img src={url} />

// ✅ Use CSS background-image — protected
<div style={{ backgroundImage: `url(${url})`, backgroundSize: 'cover', backgroundPosition: 'center' }} />
```

### Lazy Loading Images (IntersectionObserver)
```javascript
// 200px rootMargin pre-loads off-screen images
const observer = new IntersectionObserver(callback, { rootMargin: '200px' });
```

## Two-Way Support Chat

Users chat with admin via `TelegramChatButton.jsx`. Architecture:
```
User types → POST /api/support/message → saved to DB + forwarded to Telegram
Admin replies in Telegram → webhook /api/support/webhook → saved to DB
Website polls GET /api/support/messages?session_id=xxx every 3s
```
Session ID stored in `localStorage('support_session_id')`. Admin replies detected by unread badge (green dot) on chat button — `lastSeen` only updated when user closes chat (not on open).

**One-time setup**: After deploy, register Telegram webhook:
```
https://api.telegram.org/bot{TOKEN}/setWebhook?url=https://www.ailem.uz/api/support/webhook&secret_token={TELEGRAM_WEBHOOK_SECRET}
```
`secret_token` is required: the webhook refuses updates without it (403).

## Delivery Types (CheckoutPage)

| Type | `deliveryInfo.type` | Fee | Notes |
|------|---------------------|-----|-------|
| Self-pickup | `'self_pickup'` | 0 | Static store card (Yunusobod-19, 44 dom) |
| Yandex | `'home_delivery'` | 0, postpaid | Tashkent only, 11 districts; paid to Yandex separately at the actual price, never in the total |
| BTS | `'bts_delivery'` | 0 | Postpaid — paid on pickup |
| Other couriers | `'pickup'` | from `shipping_rates` | Cascading: state → city → pickup point; a point whose courier + region has no rate is refused (`DELIVERY_RATE_UNAVAILABLE`); an explicit 0 rate is free |

## API Routes

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/auth/telegram/start` | GET | Opens Telegram for sign-in (OpenID Connect, code + PKCE); `?returnTo=` page of `loginReturnPage()` |
| `/api/auth/telegram/callback` | GET | Telegram's answer: exchanges the code, sets the session cookie, returns to the page or `/login?error=` (`src/lib/telegramWebLogin.js`) |
| `/api/payme-webhook` | POST | Payme payment confirmation (updates order + inventory + bonus) |
| `/api/click-webhook` | POST | Click payment callback |
| `/api/orders` | POST | Customer checkout: server-side pricing (`src/lib/orderPricing.js`) + order insert (service role); `quote` / `create` with `expectedTotal` (409 on mismatch); separate limits for quote and create, per account when signed in, per IP for guests |
| `/api/cart/quote` | POST | **Read-only** cart/checkout amounts by the same rules as `/api/orders` (`quoteCart` + `src/lib/orderRequest.js`): per-line status, goods `subtotal`, `total` only for a valid order (else `null` + `problems`); no `expire_unpaid_orders`, nothing written; bonus balance from read-only RPC `cart_bonus_balance` (one snapshot, migration `add-cart-bonus-balance.sql`) |
| — | — | Shipping rates / pickup points: admin writes go through RPCs `admin_save_shipping_rate`, `admin_delete_shipping_rate`, `admin_save_pickup_point`, `admin_delete_pickup_point` (`add-delivery-admin-rpcs.sql`, change + audit row in one transaction) |
| `/api/support/message` | POST | Send user message + forward to Telegram |
| `/api/support/messages` | GET | Poll messages by session_id |
| `/api/support/webhook` | POST | Receive Telegram replies from admin |
| `/api/me` | GET/PATCH | Signed-in customer's own row (session cookie); PATCH only cart / favorites / phone / referredBy. From a browser, everything but the cart needs the header `X-Ailem-Customer` = the customer the page shows (`usersAPI.updateSelf(fields, { customerId })`): 409 `CUSTOMER_CHANGED` if somebody else is signed in now, 400 `CUSTOMER_REQUIRED` without it. `cart` needs `expectedCartVersion` (= `user.cart_version` last seen; it belongs to one customer): without it 400 `CART_VERSION_REQUIRED`, 409 `CART_CONFLICT` if the cart or the signed-in customer changed since (RPC `update_customer_cart`). With `cartOperationId` (guest cart merge, paid order cleanup) the save happens once per id (RPC `apply_customer_cart_operation`), `cartOperationApplied: false` if it already had |
| `/api/orders/cancel` | POST | Buyer cancels an unpaid order `{ ref }` (session or `x-order-token`); one transaction in RPC `cancel_unpaid_customer_order` → `rejected`, bonus released by the trigger; 409 `PAYMENT_IN_PROGRESS` once Payme/Click has started |
| `/api/me/orders` | GET | Signed-in customer's own orders |
| `/api/orders/status` | GET | Order status by ref: owner gets the full order, others only status fields (no delivery details) |

**Whose page is this? (`src/lib/http/customerOwner.js`)** All tabs share one session cookie, so a page can still show one customer while the session belongs to another. `/api/me` (PATCH), `/api/orders` and `/api/cart/quote` with a signed-in buyer, `/api/reviews` and `/api/review-photos` compare the header `X-Ailem-Customer` (the customer the page shows) with the session: 409 `CUSTOMER_CHANGED`, or 400 `CUSTOMER_REQUIRED` without it. Reads of orders and reviews do the same (`GET /api/me/orders`, `/api/me/reviews`, `/api/reviews/eligibility`); `/api/orders/status` then answers as to a stranger. A Bearer request may omit it; guest orders do not need it. A new browser route that reads or writes the customer's data needs the same check. Checkout data and forms belong to one customer: `checkoutData.customerId`, `key` in CheckoutPage / PaymentPage / WriteReviewPage.

**`users` is admin-only (RLS, `secure-users.sql`).** Customers never touch `users` from the browser — only through the routes above. `bonus_points` changes only via SECURITY DEFINER functions (`admin_adjust_bonus` for admins, payment/order functions on the server).
| `/api/telegram/send` | POST | Admin-only (Supabase JWT + `admin_users`) proxy for `sendMessage`/`sendPhoto` |

## Performance Optimizations

1. **Code splitting**: All pages except HomePage/ShopPage/CartPage are lazy-loaded — bundle 426 KB (was 1,420 KB)
2. **Two-phase loading**: Essential data (products/categories/reviews) first → deferred (orders/users) background
3. **Single RPC**: `get_essential_data()` — 1 DB call for 3 tables
4. **Debounced cart sync**: 500ms debounce to Supabase
5. **Background-image lazy loading**: IntersectionObserver, 200px rootMargin
6. **Console stripping**: all `console.*` removed from prod via `next.config.mjs` `compiler.removeConsole`
7. **React.memo**: ProductCard, CategoryFilter, Carousel
8. **Featured products cache**: Module-level variable (not `useRef`) — persists across all hook instances and re-mounts

## Security

- Admin auth: Supabase Auth + `admin_users` table check (two-factor gate) — JWT sessions
- XSS: DOMPurify on product descriptions
- RLS: Row-level security on all Supabase tables
- Audit logging: all admin CRUD actions logged to `audit_logs` table
- Image protection: CSS `background-image` div instead of `<img>`, context menu blocked (`GlobalEffects.jsx`)
- `SUPABASE_SERVICE_ROLE_KEY` and `TELEGRAM_BOT_TOKEN` are server-only (no `NEXT_PUBLIC_` prefix)

## Infrastructure

- **Supabase**: Mumbai (ap-south-1), project `jbdzhwenzedlwbdpguyt`
- **Hetzner**: single VM; the app runs in Docker (`docker-compose.yml`) behind Caddy. **Deploy = push to `main`** → GitHub Actions (`.github/workflows/deploy.yml`) builds the image, pushes to GHCR, then SSHes to the box (`/opt/ailem`) and runs `docker compose pull && up -d`. Full runbook: `deploy/README.md`. **Verify a deploy:** `gh run list --workflow=deploy.yml` (not Vercel — Vercel was abandoned ~2026-03).
- **Migrations**: `supabase-migrations/` — run SQL files manually in Supabase SQL Editor
- **Proxy**: `proxy.js` redirects `?admin=true` → `/admin`

## Known Limitations

- Click payment: UI disabled (PaymentPage.jsx lines 372-432 commented out)
- Address management, Settings page, Help section: placeholder UI only
- Some browsers (private mode, blocked storage): localStorage throws — in-memory fallback in `helpers.js`
- `export const dynamic = 'force-dynamic'` in root layout disables static generation

## Common Issues

- **DB 400 column not found**: Run migration SQL in Supabase SQL Editor
- **Storage upload 403**: Run `fix-storage-rls.sql`
- **Banners missing after migration**: Rewrite URLs inside `app_settings.banners` JSONB (old project URLs)
- **"Bot token not configured"**: Add `TELEGRAM_BOT_TOKEN` (no prefix) to `/opt/ailem/.env` on the server → re-deploy
- **"Invalid API key" on login**: Add `SUPABASE_SERVICE_ROLE_KEY` to `/opt/ailem/.env` on the server → re-deploy
- **Env vars not taking effect**: runtime vars live in `/opt/ailem/.env` (restart the container); build-time `NEXT_PUBLIC_*` are GitHub Actions **secrets** baked into the image at build — update the secret and re-run the deploy workflow
- **"Telegram orqali kirish vaqtincha ishlamayapti" on /login**: `TELEGRAM_OIDC_CLIENT_ID`, `TELEGRAM_OIDC_CLIENT_SECRET` or `CUSTOMER_SESSION_SECRET` missing in `/opt/ailem/.env`; if they are set, look for `telegram_login_failed` in the container log
- **Telegram refuses the return address**: BotFather → Allowed URLs must have `https://www.ailem.uz` and `https://www.ailem.uz/api/auth/telegram/callback`
- **Stale cart pricing**: Cart / checkout / payment amounts come from the server quote; do not add browser-side pricing
- **Payment pre-deduction**: Never clear the cart before payment is confirmed (PaymentStatusPage). Bonus points are reserved server-side and released if the order is not paid

## Deployment Checklist

1. Bump version in `package.json`
2. Run any new SQL migrations in Supabase SQL Editor
3. Add/update env vars: `/opt/ailem/.env` (runtime) and/or GitHub Actions secrets (build-time `NEXT_PUBLIC_*`)
4. Push to `main` → GitHub Actions builds the Docker image and SSH-deploys to Hetzner
5. Verify the deploy: `gh run list --workflow=deploy.yml` shows the run `success`
6. Test payment flows (Payme + manual)
7. Test the website on a phone browser and on desktop

## SEO Status

- `favicon.svg`, `sitemap.js`, `robots.js`, canonical tag, OG metadata — done (in `app/layout.jsx`)
- Dynamic page titles — done (`app/(shop)/product/[id]/page.jsx`)
- Nav links as `<a href>` — done (Header, BottomNav)
- `export const dynamic = 'force-dynamic'` — pages render server-side on each request (no static HTML shell)

---

**Last Updated**: 2026-12-07 (website, not a Telegram Mini App)
**Version**: 2.0.0
**Maintained By**: Ailem Development Team
