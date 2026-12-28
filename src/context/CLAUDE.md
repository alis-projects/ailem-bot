# React Contexts

Global providers are composed in `src/components/Providers.jsx`, mounted in `app/layout.jsx`.

## Provider Order

The root layout mounts `ErrorBoundary → ToastProvider → ConfirmProvider → UserProvider → CartProvider` and `GlobalEffects`.

- The shop layout mounts `StorefrontCatalogProvider`. Checkout mounts delivery providers when the page opens.
- The admin layout mounts `AdminSessionProvider`. Its admin catalog and delivery state are scoped to the verified admin ID. `AdminDataProvider` and `AdminProvider` expose those datasets to the panel.

## CatalogContext

The storefront gets products and categories in one request to `GET /api/catalog` and requests only the signed-in customer's own reviews from `/api/me/reviews`. Product detail and the home page's server render share the public API readers and payload adapter.

The admin catalog continues to use `get_essential_data` with the admin session. `refreshCatalog()` quietly refreshes after an uncertain write. An explicit full reload uses `loadCatalog({ lightweight: false })`. Both operations share a sequence so an older result cannot replace a newer result. Forms stay mounted during a refresh.

## AdminDataContext and AdminContext

The `/admin` layout mounts `AdminDataProvider`, followed by the compatibility `AdminProvider`. Orders and users load only for the current verified admin. Load results from an earlier request or admin session are ignored. The compatibility provider keeps the existing catalog and admin data fields and actions for the panel sections.

Key methods:
- `updateOrderStatus(id, status)` — «Jo'natildi»/«Yetkazildi» only (approved → shipped → delivered), checked by the database via `admin_set_order_status` with the status the list shows; throws `.code` (`not_allowed` / `status_changed`) when refused; notifies the customer once. Payment, rejection and refunds use their own operations (`approveOrder`, `rejectOrder`, Payme, `confirmReturn`)
- `approveOrder(id, reason)` — manual approval; the reason is required and journalled. Refused with `.code` `payment_open` while a Payme transaction is open (unless marked for review)
- `undoApproval(id, reason)` — undoes a manual approval once, before shipping: stock and bonuses go back, the order becomes `rejected` (`guard-unpaid-order-approval.sql`)
- `updateUserBonusPoints(userId, delta)` — delta is positive (add) or negative (deduct)
- `refreshUsers()` — reload users from DB

## AdminSessionContext

Owns the Supabase admin login and logout, saved-session restoration and verification against `admin_users`. The admin login screen and the admin layout read it. The layout mounts a fresh admin catalog when a different admin is verified. Customer login still uses `UserContext` and the separate Telegram session.

A successful lookup with no matching `admin_users` row ends the unauthorized session. An unavailable or timed-out lookup keeps the saved session and blocks the admin panel until the membership check succeeds. The admin can retry or sign out from the error screen.

## UserContext

User profile, favorites, bonus points.

- Login: the server signs the customer in (`/api/auth/telegram/callback`) and leaves the note cookie `ailem_signed_in`; whichever page opens next reads `/api/me`, merges guest favorites and cart, and drops the note (`src/utils/signedInMarker.js`). The note has a new random value for every sign-in: an answer that comes after the note, `cachedUser` or this page's customer has changed is dropped, and the page starts again (`isCurrent` in `UserContext`). A 401 while the note is there means a guest: `cachedUser` is removed. `justSignedIn` is true on that page. Without the note, on mount the cached profile (`cachedUser`) is restored and refreshed from `/api/me`
- `user.isGuest = true` when not logged in
- `updateBonusPoints(delta)` — positive/negative, updates DB + local state atomically
- `setReferredBy(referralCode)` — link user to referrer
- Favorites stored as `TEXT[]` in DB; only a guest's list is kept in localStorage. A click sends the change (add / remove, `usersAPI.changeFavorites`), never the list on the screen: that may be another customer's or out of date. Clicks made while a profile is loading wait for it (`unsaved` in `UserContext`), and only for the customer whose page was clicked. Before anybody is known they belong to the sign-in under way (the note's value; the page that finishes the sign-in keeps it as `cachedUser.signIn`), so the next customer does not get them. If that sign-in ends as a guest (no connection, 401, 429), they are dropped: the guest's list goes to whoever signs in next
- Profile cached in localStorage (in-memory fallback when storage is blocked)

## CartContext

Shopping cart with variant support.

- Cart item shape: `{ id, name, price, quantity, selectedColor, selectedSize, image, weight }`
- The cart lives in `src/utils/cartStore.js` (localStorage `cart` for a guest, `accountCart` for a signed-in customer), shared by all tabs; `CartContext` shows it and decides when to sync (500 ms after a change, on opening, on returning to the tab, when back online)
- **The app changes the same account cart.** Every save names the version it is based on (`usersAPI.saveCart`, `expectedCartVersion`); on `CART_CONFLICT` the lines changed here are put on top of the current account cart. Never save the cart without a version and never add quantities up on a retry
- Every save (`save:…`) and one-time change (`merge:…` guest cart at sign-in, `paid:…` taking out a paid order) carries a `cartOperationId`; the server applies each id once, so a lost answer cannot add quantities twice or bring back a deleted line
- `syncFailed` / `leftOutLines` / `retrySync` — shown on the cart page
- **Cart pricing**: cart lines keep the price at the time of adding. The server supplies current unit prices and totals via `POST /api/cart/quote`.
- `clearPaidOrder(orderNumber, items)` — called from PaymentStatusPage **only** after order status = `'approved'`; removes the paid quantities, keeps what was added since

## ToastContext

```javascript
import { useToast } from './ToastContext';
const toast = useToast();
toast.success('Saqlandi!');      // green, 4s
toast.error('Xatolik!');         // red, 6s
toast.warning('Diqqat!');        // yellow, 5s
toast.info('Ma\'lumot');         // blue, 4s
```

Auto-dismiss, slide-in animation, X close button. Use instead of `alert()` everywhere.

## ConfirmContext

Promise-based confirmation dialogs.

```javascript
import { useConfirm } from './ConfirmContext';
const confirm = useConfirm();
const ok = await confirm({
  title: "O'chirish?",
  message: "Bu amalni ortga qaytarib bo'lmaydi.",
  type: 'danger',            // 'danger'|'warning'|'success'|'info'
  confirmText: "O'chirish",
  cancelText: 'Bekor qilish'
});
if (ok) { /* proceed */ }
```

## PickupPointsContext

Delivery pickup locations and couriers.
- CRUD: `addPickupPoint()`, `updatePickupPoint()`, `deletePickupPoint()`, `togglePickupPointStatus()`, `duplicatePickupPoint()`
- Cascading filter: courier → state → city → points
- Filters inactive points for customer views (`filter(p => p.isActive !== false)`)

## ShippingRatesContext

Shipping cost by courier + region + weight.

```javascript
const rate = await getRate(courier, region, weight);  // returns price in UZS or null
```

## Custom Hooks (`src/hooks/`)

| Hook | Purpose |
|------|---------|
| `useProducts` | Filtering, sorting, search, featured products from the public catalog |
| `useCart` | Add/remove/update cart items |
| `useOrders` | User order history, filter by status |
| `useAppNavigate` | `onNavigate(page, data)` → Next.js `router.push(url)` bridge |
| `useBackButton` | No-op (Telegram back button not used in Next.js) |

Featured products come from visible, in-stock products with the `BEST SELLER` badge. If there are none, the page takes the newest visible, in-stock products from the catalog. The ranking is the same for every session.
