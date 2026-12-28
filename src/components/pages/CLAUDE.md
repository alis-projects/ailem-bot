# Customer-Facing Pages

17 pages in `src/components/pages/`. All receive `onNavigate` prop (bridged to Next.js router via `useAppNavigate.js`).
Page wrapper pattern: `className="pb-20 pt-16 bg-gray-50 min-h-screen"`.
All UI strings in Uzbek (Cyrillic).

## Shopping

### HomePage
- Hero banners (Carousel), countdown timer, category grid, featured products
- Background: `#f5f5f5`, cards: `rounded-2xl shadow-md`
- Banners: no text overlay (text baked into images)
- Featured products: module-level cache in `useProducts.js` (not `useRef` — persists across re-mounts)

### ShopPage
- Full catalog: search (300ms debounce), cascading filters (category → material → color → size), sorting
- Product grid: `grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4` (single column mobile)
- Smart cascade: materials filtered by category, colors by category+material, sizes by all three
- Filter options only show values with matching visible products
- Filter dropdown uses React Portal (`CustomDropdown.jsx`) to escape `overflow-x-auto` parent
- Focus ring fix: `pt-1 px-1 -ml-1` on overflow container

### ProductPage
- Lightweight data shown instantly from cache; full data (description/images/a_plus_content) fetched on-demand via `productsAPI.getById()`
- Main image: CSS `background-image` div (not `<img>`) — prevents Telegram long-press
- Thumbnails: also `background-image`
- Reviews, related products, A+ content below fold

### CartPage
- **Amounts (PR C):** regular unit price, line total and subtotal come from `POST /api/cart/quote` via `useCartQuote` (`account: 'guest'`, goods only: no bonus, no delivery, no session needed). The request carries only ids, variant, colour/size and quantities; server line i = cart line i. First request at once, a burst of +/- waits for 400 ms of quiet, only the answer to the latest request counts. While recalculating: «Hisoblanmoqda…» in the amounts and on the checkout buttons, which are disabled. A quote error is shown with «Qayta urinish»; checkout stays disabled.
- Server line problems (`out_of_stock` with `available`, `variant_unavailable`, …) are shown on the line and block checkout.
- Whether a line is on sale is decided by the server once it has answered: status `unavailable` → listed in «Sotuvda yo'q mahsulotlar» with «Olib tashlash», checkout blocked; `ok` → shown and priced even if the browser catalog is stale and still hides the product. The last server status per cart line is kept while the next request is pending; before the first answer the browser catalog is the guess. Checkout follows only the answer to the latest request. When the catalog hides every line, the page does not say «Savatda hech narsa yo'q» until the server confirms: it shows «Hisoblanmoqda…» or the quote error with «Qayta urinish».
- From the browser catalog only: the picture, the current variant name, the + button stock limit.

### FavoritesPage
- Products WITH variants → navigate to ProductPage (user selects variant before adding)
- Products WITHOUT variants → add directly to cart
- Hidden products filtered out

## Checkout Flow

### CheckoutPage
Delivery types (stored as `deliveryInfo.type`):

| Type | Value | Fee | Notes |
|------|-------|-----|-------|
| Self-pickup | `'self_pickup'` | 0 | Static store card shown |
| Yandex | `'home_delivery'` | 0, `postpaid` | Tashkent only, 11 districts. Paid to Yandex separately at the actual price — never added to the total (even if `shipping_rates` has a Yandex row); screens say «Alohida to'lanadi», never «Bepul» (`src/utils/deliveryCharge.js`) |
| BTS | `'bts_delivery'` | 0 | Postpaid — paid on pickup, manual address textarea |
| Other couriers | `'pickup'` | calculated | Cascading state → city → pickup point |

Self-pickup address (`SELF_PICKUP_ADDRESS` constant):
- AILEM Do'koni, Yunusobod-19, 44 dom, Toshkent
- Hours: 09:00–18:00, Phone: +998 99 221 11 12

Self-pickup and BTS are special-cased — no cascading dropdowns, no shipping rate lookup.

Per-variant weight: `handleAddToCart` overrides `product.weight` with variant's weight.

**Amounts (PR B):** every amount on CheckoutPage comes from `POST /api/cart/quote` via `useCartQuote` (`src/hooks/useCartQuote.js`) — no client-side pricing. Only price inputs are sent (lines, courier / pickup point id, bonus choice); typing a name or address does not re-price. First request at once, a burst of quick changes waits for 400 ms of quiet, only the answer to the latest request counts (older ones aborted and ignored). While recalculating: «Hisoblanmoqda…» for the amounts and on the button, which is disabled. Problem lines (`out_of_stock`, `unavailable`, …) and delivery problems are shown and block the way to payment. `valid` = priceable only: required fields (name, full phone, courier, Yandex district + address, BTS address, pickup point) are checked separately by `missingCheckoutFields`. The total the buyer saw goes to PaymentPage as `checkoutData.quotedTotal`.

### PaymentPage
- The quote is bound to ONE request: the current cart lines, the signed-in user (`scope`) and the checkout data (`useCartQuote` with `checkoutAPI.quote`). When any of them changes, the old total is hidden at once («Hisoblanmoqda…») and Payme is disabled until the answer to the latest request arrives; older answers are ignored. Create sends exactly the request the confirmed total was priced for; a `TOTAL_MISMATCH` quote or a create error belongs to that quote run (`useCartQuote().run`) and is dropped for good on any change — also when the cart returns to an earlier content (2 → 3 → 2), where Payme waits for the new answer.
- Re-quotes on `/api/orders`; if the server total differs from `quotedTotal` (or create answers `TOTAL_MISMATCH`), shows «Buyurtma summasi o'zgardi» old → new and keeps the Payme button disabled until «Yangi summani tasdiqlayman». `expectedTotal` sent to create = the confirmed total; the server still re-prices and checks it.
- Creates order with status `'pending'`
- Stores `pendingPayment` in localStorage: `{ orderId, paymentMethod, statusToken, customerId, items, timestamp }`; `customerId` = who sent the order (null: a guest)
- Opens Payme by redirecting the page (`window.location.href = paymentUrl`)
- The server settles bonus points. PaymentStatusPage clears the cart after approval in the browser that started that order.
- Click payment: disabled (lines 372–432 commented out)

### PaymentStatusPage
- Checks the order immediately and then every 3s, up to 6 attempts. A missing order ID shows an invalid-link message.
- Clears the cart on 'approved' only when the browser started that order. The order result can be opened from other browsers without affecting their carts. Rejected payments and timeouts preserve the cart.
- Stops polling on navigation. A signed-in order owner is redirected to OrderDetailsPage after 4s.

**Critical rule**: Never deduct user resources (cart, bonus) before payment is confirmed.

## Account Management

### ProfilePage
- Bonus card: red gradient (`from-accent to-red-600`), shows `user.bonusPoints`
- Menu: Orders, Reviews (removed: Addresses, Settings, Help — stubs deleted)

### OrderHistoryPage / OrderDetailsPage
- Status flow: `pending → approved → shipped → delivered`
- Telegram notification sent on each status change

### MyReviewsPage
- Two tabs: pending reviews (delivered orders without reviews) + approved reviews
- All strings in Uzbek

### WriteReviewPage
- Star rating 1–5 (labels: Yomon/Qoniqarli/Yaxshi/Juda yaxshi/Ajoyib)
- Comment (min 10 chars), up to 5 images (uploaded to Supabase Storage)
- Image upload: `storageAPI.uploadProductImage()` → permanent URLs stored, object URLs for preview

### ReferralsPage
- Shows `user.referrals` count and referral link
- Commission rate from `GET /api/referral-rate` → `{ rate, enabled }` (only this rate; same rule as `payment_internal.fulfill_order`, `src/lib/referralRate.js`). 0 → «o'chirilgan»; load error → message + «Qayta urinish», never a made-up %
- All strings in Uzbek

### LoginPage
- «Telegram orqali kirish» is a plain link to `GET /api/auth/telegram/start?returnTo=…`; the server does the rest (`src/lib/telegramWebLogin.js`)
- `telegramReady` (from the server page) is false when sign-in is not configured: then only the guest button is shown
- `?error=cancelled|expired|failed|unavailable|busy` from the callback is explained in Uzbek
- `returnTo` goes through `loginReturnPage()` (`src/utils/navigation.js`): order history, referrals or a product, otherwise home

## Common Patterns

```javascript
// Navigation
const MyPage = ({ onNavigate }) => {
  return (
    <div className="pb-20 pt-16 bg-gray-50 min-h-screen">
      <button onClick={() => onNavigate('shop')}>...</button>
      <button onClick={() => onNavigate('product', { id: '123' })}>...</button>
    </div>
  );
};
```

```javascript
// Translation (all UI must be Uzbek)
import { t } from '../../utils/translation-fallback';
<h1>{t('page.title')}</h1>
<p>{t('shop.productsFound', { count: n })}</p>
```

```javascript
// Toast (no alert() anywhere — use toast)
import { useToast } from '../../context/ToastContext';
const toast = useToast();
toast.warning('Iltimos, to\'ldiring');
```

## Lazy Loading
Next.js (App Router) splits code per route automatically — each page under `app/(shop)/` is its own chunk. Heavy admin-only widgets (e.g. the rich-text editor) load with `next/dynamic`. (The old Vite `App.jsx` with `lazyWithRetry()` no longer exists.)
