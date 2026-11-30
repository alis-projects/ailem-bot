// «Mening sharhlarim» (Sharhlar audit 2026-11-29, items 2 and 5).
//
// Order items exist in two formats:
//   new: { productId, productName, image, ... }
//   old: { id, name, image?, ... }            (4 of 19 delivered items in production)
// The server's purchase check (src/lib/reviewPhotos.js reviewEligibility)
// already reads both; the page now reads them the same way.

export const RECEIVED_STATUSES = ['delivered', 'completed'];

export const itemProductId = (it) => String(it?.productId ?? it?.product_id ?? it?.id ?? '');
const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
// placeholder names the API puts in when a product has no name (old and current)
const UNKNOWN = new Set(['Unknown Product', "Noma'lum mahsulot"]);

export function itemName(it, product) {
  return clean(it?.productName) || clean(it?.product_name) || clean(it?.name) || clean(product?.name) || '';
}
export function itemImage(it, product) {
  return clean(it?.image) || clean(it?.productImage) || clean(product?.image) || null;
}

const reviewProductId = (r) => String(r?.productId ?? r?.product_id ?? '');
const reviewAuthor = (r) => String(r?.userId ?? r?.user_id ?? '');

// orders: the customer's orders (app format: id = order number, dbId = uuid)
// reviews: reviews known to the page (own copies carry the author id)
// products: catalog products, for names / images of old-format items
// → { toWrite, pending, published }
//   toWrite   — one entry per received product without a review of this customer
//   pending   — own reviews waiting for moderation (approved !== true)
//   published — own approved reviews
export function buildMyReviews({ orders, reviews, userId, products }) {
  const byId = new Map((Array.isArray(products) ? products : []).map(p => [String(p.id), p]));
  const own = (Array.isArray(reviews) ? reviews : []).filter(r => userId != null && reviewAuthor(r) === String(userId));
  const reviewed = new Set(own.map(reviewProductId));

  const received = (Array.isArray(orders) ? orders : []).filter(o => RECEIVED_STATUSES.includes(o?.status));
  const itemInfo = new Map(); // productId → { name, image } from any received order
  const toWrite = [];
  const seen = new Set();
  for (const order of received) {
    for (const it of Array.isArray(order.items) ? order.items : []) {
      const pid = itemProductId(it);
      if (!pid) continue;
      const product = byId.get(pid);
      if (!itemInfo.has(pid)) itemInfo.set(pid, { name: itemName(it, product), image: itemImage(it, product) });
      if (reviewed.has(pid) || seen.has(pid)) continue;
      seen.add(pid);
      toWrite.push({
        productId: pid,
        name: itemName(it, product),
        image: itemImage(it, product),
        orderNumber: order.orderNumber ?? order.id ?? null,
        orderDbId: order.dbId ?? null
      });
    }
  }

  const view = (r) => {
    const pid = reviewProductId(r);
    const product = byId.get(pid);
    const fromOrder = itemInfo.get(pid);
    const ownName = clean(r.productName) && !UNKNOWN.has(clean(r.productName)) ? clean(r.productName) : null;
    return {
      ...r,
      productId: pid,
      name: ownName || clean(product?.name) || fromOrder?.name || '',
      image: clean(r.productImage) || clean(product?.image) || fromOrder?.image || null
    };
  };
  const newestFirst = (a, b) => String(b.createdAt ?? b.created_at ?? '').localeCompare(String(a.createdAt ?? a.created_at ?? ''));
  const ownSorted = [...own].sort(newestFirst);
  return {
    toWrite,
    pending: ownSorted.filter(r => r.approved !== true).map(view),
    published: ownSorted.filter(r => r.approved === true).map(view)
  };
}
