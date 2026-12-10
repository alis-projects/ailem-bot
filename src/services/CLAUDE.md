# Services

## api.js — Main API Module

`src/services/api.js` re-exports the APIs from `src/services/api/` for existing callers. Continue importing from `api.js`. The API modules map database snake_case fields to application camelCase where needed.

| File | Contains |
|------|----------|
| `api/catalog.js` | `essentialDataAPI`, `categoriesAPI`, `productsAPI`, `isDefinitiveError`, `productSaveError` |
| `api/delivery.js` | `pickupPointsAPI`, `shippingRatesAPI`, `DeliveryWriteError` |
| `api/checkout.js` | `checkoutAPI`, `CheckoutError` and checkout request builders |
| `api/orders.js` | `ordersAPI` |
| `api/reviews.js` | `reviewsAPI` |
| `api/users.js` | `usersAPI` |
| `api/settings.js` | `settingsAPI` |
| `api/storage.js` | `storageAPI` and storage path helpers |
| `api/walkInCustomers.js` | `walkInCustomersAPI` |
| `api/stockNotifications.js` | `stockNotificationsAPI`, `subscriptionMatches` |
| `api/uzumClicks.js` | `uzumClicksAPI` |
| `api/migration.js` | `migrationAPI` |
| `api/shared.js` | `fetchAllRows`, `PUBLIC_REVIEW_COLUMNS` |

## Order and cart amounts (server)

The browser never decides an amount that is charged. Both routes below price a cart with `src/lib/orderPricing.js` from live data loaded by `src/lib/orderRequest.js` (`parseLines`, `resolveDelivery`, `loadPricingData`, `readBonusBalance`):

- `POST /api/cart/quote` — **read-only**. `quoteCart()` reports every problem per line (`ok` / `out_of_stock` with summed `requested` + `available` / `bad_quantity` / `unavailable` / `variant_unavailable`), `subtotal` = goods, `delivery` = `null` until a courier is chosen, `total` only when the order is valid (`valid` = priceable; contact/address are checked only at create; bonus figures are final only when valid). It does not call `expire_unpaid_orders()`; `readBonusBalance` calls the read-only SQL function `cart_bonus_balance` (`supabase-migrations/add-cart-bonus-balance.sql`, service_role only): balance + the points that function would release (unpaid > 24 h, same WHERE), in ONE statement = one snapshot, so a reservation released at the same moment is counted exactly once. Run that migration before deploying the route. Never split it back into two reads (a release in between showed 20 instead of 50).
- `POST /api/orders` — `priceOrder()` (strict: throws the first problem, same codes/messages) for `quote` and `create`; `create` re-prices and requires `expectedTotal` to equal the server total (409 `TOTAL_MISMATCH`).
- For a valid cart both give the same total (tests: `cartQuote.test.js`, `cartQuoteRoute.test.js`). Change pricing rules only in `orderPricing.js`, never in one route.

### categoriesAPI
- `getAll()`, `create(data)`, `update(id, updates)`, `delete(id)`, `toggleVisibility(id, visible)`
- create/update share normalization + `validateCategory` (name ≤100, image required); errors carry `code` + `definitive` (`category_duplicate`, `category_in_use`, `category_forbidden`, `category_stale`, `migration_required`, `outcome_unknown`, …)
- `save({ opId, id?, name, image, expectedName? })` → `admin_save_category_audited` RPC (create or update, including product rename and audit in the same transaction). Replaying a committed `opId` skips the write and audit.
- `resolveWrite(opId)` → `resolve_category_write`: `'committed' | 'aborted'` (waits for an in-flight save) or `'unknown'` on any error
- `delete(id)` → `admin_delete_category_audited` returns `deleted` with the row's image, or `not_found` to refresh the catalog after a repeat. The RPC uses the product-membership trigger before deleting.
- Category mutations fall back to legacy writes and browser audit only on `PGRST202`, before `add-category-audit-rpcs.sql`.
- `reorder(ids)` → `reorder_categories` RPC, must return `ids.length`; `countProducts(name)`
- `isDefinitiveError(err)` — true when the server answered (SQLSTATE / PGRST code); false for network/timeouts (outcome unknown)

### productsAPI
- `getAll(preloadedReviews?)` — accepts pre-fetched reviews to avoid duplicate DB call
- `getById(id)` — full product data including `description`, `images[]`, `a_plus_content`; called on ProductPage mount
- `create(data)`, `update(id, updates)`, `delete(id)`, `toggleVisibility(id, visible)`
- After the product delete is committed, `AdminContext` reads the deleted row from the audit entry and passes the main, gallery, variant and A+ images to `cleanupUnusedImages`. It removes only owned files that are no longer referenced.

### essentialDataAPI
- `get(lightweight=true)` — single RPC call `get_essential_data()` → products + categories + reviews
- `lightweight=true` omits heavy columns. `productsAPI.getById()` uses `get_catalog_product` for details. After `restrict-customer-catalog-fields.sql`, both reads omit barcodes for customers and retain them in the admin session.

### ordersAPI
- `getAll()`, `getById(id)`, `getByUser(userId)`, `create(order)`, `setStatus(ref, expected, status)` (RPC admin_set_order_status), `delete(id)`

### reviewsAPI
- `getAll()`, `getByProduct(productId)`, `create(review)`
- `approve(id)` / `delete(id)` (admins) → RPC `admin_approve_review` / `admin_delete_review` (migration `add-review-moderation-audit.sql`): change + «Audit tarixi» row (`review.approve` / `review.delete`, admin and time stamped by the DB) in one transaction; returns `'ok' | 'already_approved' | 'not_found' | 'forbidden'`; no row when nothing changed. Direct UPDATE/DELETE on `reviews` is revoked.

### usersAPI
- `getAll()`, `getByTelegramId(id)`, `create(data)`, `update(id, updates)`
- `updateBonusPoints(id, points)` — `points` is the **absolute new value** (not delta)
- `updateRole(id, role, adminEmail)` — auto-logs audit trail

### settingsAPI
- `getSettings()` / `updateSettings()` — banners JSONB, countdown timer
- `getBonusSettings()` / `updateBonusSettings()` — referral % and purchase bonus %
- `getInventorySettings()` / `updateInventorySettings()` — low stock threshold
- ⚠ `app_settings.banners` JSONB contains absolute URLs — must rewrite after Supabase project migration

### storageAPI
- `uploadProductImage(file)` → `{ url }` — uploads to `product-images` bucket
- `uploadImage()` validates type/size first (`validateImageFile`, default ≤10 MB images incl. SVG/HEIC); `uploadCategoryImage(file)` uses stricter category rules
- `referenceStatus(url)` → `storage_reference_status` RPC → `{ status: 'referenced'|'unreferenced'|'unknown', bucket, path }` by canonical object identity; any error → `unknown`
- `extractOwnedStoragePath(url)` — like `extractStoragePath` but only for this project's bucket URL
- `deleteImage(path)` — throws `storage_not_removed` when Storage removed nothing (missing object or refused by policy)
- Bucket requires RLS policies — see `fix-storage-rls.sql` if uploads return 403

### Other APIs
- `walkInCustomersAPI` — POS customer records
- `pickupPointsAPI` — delivery pickup locations (`api/delivery.js`; admin writes via RPCs `admin_save_pickup_point` / `admin_delete_pickup_point`)
- `shippingRatesAPI` — courier pricing by region/weight (`api/delivery.js`; admin writes via `admin_save_shipping_rate` / `admin_delete_shipping_rate`)
- `auditLogsAPI` — audit trail read
- `stockNotificationsAPI` — back-in-stock request management

## telegram.js

Telegram Bot API wrapper (`src/services/telegram.js`).

- `sendTelegramMessage(chatId, text, options)` — send text message
- `sendTelegramPhoto(chatId, photoUrl, caption)` — send photo with HTML caption
- `notifyAllUsersNewProduct(product, users)` — loops all users with 50ms delay between messages (Telegram rate limit ~30 msgs/sec); skips invalid chat IDs (e.g., `'demo-1'`)
- Order status notification messages:
  - `approved`: order confirmed
  - `shipped`: order shipped
  - `delivered`: order delivered
  - `rejected`: order rejected + `@ailem_yordam` support handle

**Security**: the bot token is server-only (`TELEGRAM_BOT_TOKEN`). Client helpers go through `callTelegram()` (`telegramProxy.js`) → `POST /api/telegram/send`, which verifies the caller's Supabase JWT + `admin_users` row and only allows `sendMessage`/`sendPhoto`. All callers are admin-panel code. Never read a bot token in client code or pass it as a `NEXT_PUBLIC_`/`VITE_` build arg.

## payme.js

- `generatePaymeLink({ orderId, amount, description, account, returnUrl })`
- `amount` is in UZS — internally converted to tiyin (× 100)
- Parameters are Base64-encoded
- `orderId` here is the numeric `paymeOrderId` field (not the `ORD-xxx` order number)

## click.js

- `generateClickLink({ orderId, amount, description, returnUrl })`
- `amount` in UZS (not tiyin)
- Currently disabled in UI (PaymentPage.jsx lines 372–432 commented out)

## Payme Webhook (`app/api/payme-webhook/route.js`)

Next.js API Route (serverless) handling Payme payment callbacks.
On successful payment:
1. Verifies merchant credentials
2. `PerformTransaction` calls the service-role-only RPC `payme_perform_transaction` (`supabase-migrations/add-payment-fulfillment.sql`): in ONE database transaction it sets `'approved'` / state 2, deducts inventory and awards bonus points from `order.subtotal` (referral commission to referrer), once per order (`orders.fulfilled_at`). A failure changes nothing; a retry returns the stored result.
3. `CreateTransaction` binds the transaction in the RPC `payme_create_transaction`, which refuses another transaction while one is active/performed or the order is not pending
4. Sends Telegram notifications only after the commit (never part of the payment transaction)

The Click webhook uses `click_complete_payment` the same way (base = `order.total`, no referral commission — as before). Never move stock/bonus updates back into JS read-modify-write calls.

**Note**: This webhook awards bonus to the **referrer**. PaymentStatusPage deducts bonus from the **buyer** (for bonus points used at checkout). These are two separate operations.

## Support Chat (`app/api/support/`)

### message/route.js — POST
Receives `{ session_id, message, user_name, user_id }` from website.
- Generates `session_id` (uuid) if none provided
- Saves `{ session_id, sender: 'user', message }` to `support_messages` table
- Forwards to admin Telegram:
  ```
  💬 Sayt orqali xabar
  👤 Ali (ID: 123)
  🔑 Session: abc-123

  User's message here
  ```
- Returns `{ session_id, id }`

### messages/route.js — GET
`GET /api/support/messages?session_id=xxx`
Returns all messages for session ordered by `created_at`. Polled every 3s by `TelegramChatButton.jsx`.

### webhook/route.js — POST
Receives Telegram bot updates.
- Processes `message.reply_to_message` (admin replying in Telegram)
- Also processes `<uuid>\ntext` format if admin sends a new message with session ID prefix
- Extracts `session_id` via regex `/Session: ([\w-]+)/`
- Saves `{ session_id, sender: 'admin', message: reply_text }` to DB
- Always returns 200 (Telegram requires this)

**One-time webhook registration** (after deploy):
```
https://api.telegram.org/bot{TOKEN}/setWebhook?url=https://www.ailem.uz/api/support/webhook
```

## auditLog.js

```javascript
import { logAuditAction, AUDIT_ACTIONS } from './auditLog';

// AUDIT_ACTIONS: 'create' | 'update' | 'delete' | 'approve' | 'reject' | 'notify'
await logAuditAction(
  AUDIT_ACTIONS.UPDATE,
  'product',       // entity_type
  productId,       // entity_id
  oldData,         // before state (null for creates)
  newData          // after state (null for deletes)
);
```

All admin CRUD actions must call this.

## Console Logging Style

```javascript
console.log('✅ Product created:', product);
console.error('❌ Failed:', error);
console.log('💳 Payment processing...', { orderId });
console.log('📦 Order approved:', orderId);
```

Emoji prefixes: `🔍` loading, `✅` success, `❌` error, `⚠️` warning, `🔄` refresh, `💾` save, `📥` receive, `💳` payment, `📦` order.

All `console.*` stripped from production via `next.config.mjs` `compiler.removeConsole`.

## Review photos (secure-review-photos.sql)

- Customers never write to storage. `reviewsAPI.uploadPhoto(file, productId)` → `POST /api/review-photos` (session cookie, delivered purchase, no review yet; ≤ 5 MB; JPEG / PNG / WebP decided by the file's bytes; EXIF / XMP / text metadata removed) → private bucket `review-photos`, row in `public.review_photos` (server only).
- `reviewsAPI.submit({ ..., photoIds })` — only photos this customer uploaded for this product and not attached yet; `images` links are refused.
- Cleanup of the private bucket `review-photos`: `POST /api/admin/review-photos/cleanup` (admin Bearer token; body `{ apply: true }` to remove, otherwise dry run) → `src/lib/reviewPhotoCleanup.js`. Removes only unattached photos (deleted review / form never sent) and files without a row, older than 24 h; attached photos (moderation or published) and other buckets are never touched; safe to repeat after a storage failure. Not scheduled — run by hand.
- `GET /api/review-photos/<id>` serves the file: everyone after approval, before that only the author (cookie) or an admin (`Authorization: Bearer`); admin cards load them with `components/admin/shared/ReviewPhotos.jsx`.
- `product-images` accepts INSERT from admins only (restrictive policy `product_images_insert_admins_only`).
