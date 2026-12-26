# Utility Modules

## helpers.js

Core utilities used throughout the app.

- `formatPrice(amount)` → `"150 000 so'm"` (Uzbek number format with spaces)
- `formatDate(dateString)` → `"DD.MM.YYYY"` (Uzbek locale)
- `generateOrderNumber()` → `"ORD-{timestamp}-{random}"`
- `generateReferralCode(userName)` → short unique code
- `calculateTimeRemaining(endDate)` → `{ days, hours, minutes, seconds, expired }`
- `calculateBonusPoints(amount)` — percentage of order subtotal
- `calculateMaxBonusUsage(orderTotal)` — max 20% of order total
- `bonusPointsToDollars(points)` — 1 point = 1 UZS (configurable)
- `getStatusColor(status)` → Tailwind CSS class
- `getColorHex(colorName)` → hex string (Uzbek color names)
- `copyToClipboard(text)`, `truncateText(text, maxLength)`
- `validateEmail(email)`, `validatePhone(phone)`

### localStorage wrapper (safe when storage is blocked)
```javascript
saveToLocalStorage(key, value)    // Falls back to in-memory when localStorage throws
loadFromLocalStorage(key, default) // Returns default if missing
removeFromLocalStorage(key)
```
Some browsers throw when accessing `window.localStorage` (private mode, blocked site data) — the wrapper catches this and uses an in-memory Map as fallback.

## translation-fallback.js

The translation map in this module uses Uzbek (Latin).

```javascript
import { t } from './translation-fallback';
t('cart.title')                              // simple key
t('shop.productsFound', { count: 5 })        // with interpolation
```

Keys use dot notation: `'cart.title'`, `'payment.payme'`, `'nav.home'`.
If a key is missing, the raw key string is displayed. Add the translation in this module.

All customer-facing UI must use Uzbek strings. No English in displayed text.

## variants.js

Variant management for color × size combinations.

- `generateVariants(colors, sizes)` — cartesian product
- `findVariant(variants, color, size)` — a unique color and size match, ignoring case and surrounding whitespace
- `updateVariant(variants, color, size, updates)` — immutable update, returns new array
- `getTotalVariantStock(variants)` — sum of all variant stocks
- `updateVariantStock(variants, color, size, stock)` — set absolute stock value

## validation.js

- `validateProduct(data)` checks product fields before saving.
- `validateCategory(data)` checks the category name and image.
- `validateImageFile(file, rules)` checks the type and size for an upload.

## analytics.js

Revenue metrics for AnalyticsSection admin panel.

- `getTotalRevenue(orders)`, `getMonthlyRevenue(orders)`, `getWeeklyRevenue(orders)`
- `getAverageOrderValue(orders)`
- `getMonthOverMonthGrowth(orders)` → percentage change
- `get7DayChartData(orders)` → array of `{ date, revenue }` for last 7 days
- `getOrdersByStatus(orders)` → count per status

## export/

The admin sections import the browser download functions from this folder. Orders, order items, products, users, reviews and walk-in customers offer Excel by default and CSV for import.

- XLSX uses text cells for phones, barcodes, SKUs and order numbers. Prices and quantities use numeric cells. Headers are in Uzbek and dates use Tashkent time.
- CSV uses comma delimiters, CRLF line endings and UTF-8. `safeCell` prefixes formula-like text with an apostrophe.
- `table.js` prepares rows for both formats. `xlsx.js` writes the workbook without formulas or external dependencies.

## recommendations.js

Product recommendation engine for RelatedProducts component.
All functions filter `product.visible !== false` (hidden products excluded).

- `getRelatedProducts(product, allProducts)` — combined score: category + tags + price
- `getSameCategoryProducts(product, allProducts)` — same category_id
- `getSimilarTagProducts(product, allProducts)` — tag overlap
- `getSimilarPriceProducts(product, allProducts)` — within ±30% price range
- `getBestSellerProducts(allProducts)` — highest stock turnover (approximated)
- `getFrequentlyBoughtTogether(product, orders, allProducts)` — co-occurrence in orders

## shippingLabel.js / packingSlip.js

Browser print API for physical documents.

- `printShippingLabel(order)` — single label
- `printBatchShippingLabels(orders)` — batch print
- `printPackingSlip(order)` — packing slip

All print HTML is built with the ``html`…` `` tag from `safeHtml.js`, which escapes every inserted value: order texts come from customers, and the print window can read the admin session. Never use a plain template string there.

## locationTranslations.js

Uzbek region and city names for shipping dropdowns.
`UZBEKISTAN_REGIONS` and `UZBEKISTAN_CITIES` maps.

## navigation.js

Maps page names to URL paths for `useAppNavigate` hook.

```javascript
getHref('product', { id: '123' })   // → '/product/123'
getHref('orders', { id: '456' })    // → '/orders/456'
getHref('payment/status', { order: 'x', method: 'payme' })  // → '/payment/status?order=x&method=payme'
```

## checkUploadPermissions.js

Diagnostic tool for Supabase Storage upload issues.
Run `checkUploadPermissions()` in browser console to test bucket RLS policies.
If uploads return 403: run `fix-storage-rls.sql` in Supabase SQL Editor.

## Image Protection Pattern

Mobile browsers offer «Save image» on long-press of `<img>` elements; product photos are shown as CSS `background-image` instead, and the context menu is blocked (`GlobalEffects.jsx`).

```javascript
// ❌ Long-press offers «Save image»
<img src={url} />

// ✅ Protected — use CSS background-image
<div
  style={{
    backgroundImage: `url(${url})`,
    backgroundSize: 'cover',
    backgroundPosition: 'center'
  }}
/>
```

Also disable context menu via `GlobalEffects.jsx`:
```javascript
document.addEventListener('contextmenu', (e) => {
  if (e.target.tagName === 'IMG') e.preventDefault();
});
```

### Lazy Loading with IntersectionObserver

`loading="lazy"` only works on `<img>`. For background-image divs:

```javascript
const observer = new IntersectionObserver(
  ([entry]) => { if (entry.isIntersecting) setVisible(true); },
  { rootMargin: '200px' }  // pre-load 200px before entering viewport
);
observer.observe(ref.current);
return () => observer.disconnect();
```

## Boolean Visibility Filter

```javascript
// ✅ Handles undefined/null gracefully (new products without explicit visible=true still show)
items.filter(i => i.visible !== false)

// ❌ Excludes items where visible is undefined (breaks for products without the field)
items.filter(i => i.visible === true)
```
