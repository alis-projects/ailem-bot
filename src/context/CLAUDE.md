# React Contexts

Global providers are composed in `src/components/Providers.jsx`, mounted in `app/layout.jsx`.

## Provider Order (Providers.jsx)

```
ErrorBoundary
  ToastProvider
    ConfirmProvider
      UserProvider
        CatalogProvider
          AdminSessionProvider
            PickupPointsProvider
              ShippingRatesProvider
                CartProvider
                  {children}
                  <GlobalEffects />
```

## CatalogContext

Products, categories, reviews and catalog loading state. The storefront reads it directly. The catalog loads through `get_essential_data` in one DB call and merges the customer's own reviews asynchronously. `lightweight=true` omits `description`, `images` and `a_plus_content`. The product page fetches them on demand via `productsAPI.getById()`.

`refreshCatalog()` quietly refreshes products and categories after an uncertain write. The explicit full reload uses `loadCatalog({ lightweight: false })`. Both operations share a sequence so only the newest response can update the catalog. The admin panel keeps its sections mounted while refreshing.

## AdminDataContext and AdminContext

The `/admin` layout mounts `AdminDataProvider`, followed by the compatibility `AdminProvider`. Orders and users load only for the current verified admin. Load results from an earlier request or admin session are ignored. The compatibility provider keeps the existing catalog and admin data fields and actions for the panel sections.

Key methods:
- `updateOrderStatus(id, status)` — «Jo'natildi»/«Yetkazildi» only (approved → shipped → delivered), checked by the database via `admin_set_order_status` with the status the list shows; throws `.code` (`not_allowed` / `status_changed`) when refused; notifies the customer once. Payment, rejection and refunds use their own operations (`approveOrder`, `rejectOrder`, Payme, `confirmReturn`)
- `updateUserBonusPoints(userId, delta)` — delta is positive (add) or negative (deduct)
- `refreshUsers()` — reload users from DB

## AdminSessionContext

Owns the Supabase admin login and logout, saved-session restoration and verification against `admin_users`. The admin login screen and the compatibility bridge read it. The provider refreshes the catalog when the verified identity changes after initialization. Customer login still uses `UserContext` and the separate Telegram session.

A successful lookup with no matching `admin_users` row ends the unauthorized session. An unavailable or timed-out lookup keeps the saved session and blocks the admin panel until the membership check succeeds. The admin can retry or sign out from the error screen.

## UserContext

User profile, favorites, bonus points.

- Login: Telegram Login Widget on the website → `POST /api/auth/telegram-login` (server checks the signature, sets the session cookie); on mount the cached profile (`cachedUser`) is restored and refreshed from `/api/me`
- `user.isGuest = true` when not logged in
- `updateBonusPoints(delta)` — positive/negative, updates DB + local state atomically
- `setReferredBy(referralCode)` — link user to referrer
- Favorites stored as `TEXT[]` in DB, cached in localStorage
- Profile cached in localStorage (in-memory fallback when storage is blocked)

## CartContext

Shopping cart with variant support.

- Cart item shape: `{ id, name, price, quantity, selectedColor, selectedSize, image, weight }`
- Persistent in localStorage, synced to Supabase (debounced 500ms)
- **Cart pricing**: cart lines keep the price at the time of adding. The server supplies current unit prices and totals via `POST /api/cart/quote`.
- `clearCart()` — called from PaymentStatusPage **only** after order status = `'approved'`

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
