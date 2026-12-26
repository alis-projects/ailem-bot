// Shared by /api/me and /api/orders/* (server-only)
import { createHash } from 'node:crypto';

export const ORDER_REF_RE = /^[A-Za-z0-9-]{6,64}$/;

// Fields returned to the customer (their own row)
export const SELF_COLUMNS = 'id, telegram_id, name, username, phone, photo_url, bonus_points, referral_code, referred_by, referrals, total_orders, favorites, cart, role, created_at';
export async function referralCount(supabase, code) {
  if (!code) return 0;
  const { count, error } = await supabase.from('users').select('id', { count: 'exact' }).eq('referred_by', code).limit(1);
  if (error) throw error;
  return count ?? 0;
}
// Names one exact state of one customer's cart: a tab that still shows the
// previous customer cannot save into the account signed in since. Clients send back the version they
// last saw, and the save is refused if the cart has changed since. The input is
// always the stored jsonb, whose key order is fixed by Postgres.
export const cartVersion = (customerId, storedCart) =>
  createHash('sha256').update(JSON.stringify([String(customerId), storedCart ?? []])).digest('hex');

const CART_VERSION_RE = /^[a-f0-9]{64}$/;
// Named by the browser: merge:<uuid>, paid:<order number>
const CART_OPERATION_RE = /^[A-Za-z0-9:_-]{1,100}$/;
const MAX_CART_ITEMS = 100;
const MAX_FAVORITES = 500;
const MAX_JSON_BYTES = 64 * 1024;
const PHONE_RE = /^\+?\d{7,15}$/;


// Validate the allowed customer profile changes.
export function validatePatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'BAD_REQUEST' };
  const allowed = ['cart', 'expectedCartVersion', 'cartOperationId', 'favorites', 'guestFavorites', 'phone', 'referredBy'];
  const keys = Object.keys(body);
  if (!keys.length || keys.some(k => !allowed.includes(k))) return { error: 'BAD_REQUEST' };
  const out = {};
  if ('cart' in body) {
    if (!Array.isArray(body.cart) || body.cart.length > MAX_CART_ITEMS) return { error: 'BAD_CART' };
    if (body.cart.some(i => !i || typeof i !== 'object' || Array.isArray(i))) return { error: 'BAD_CART' };
    if (JSON.stringify(body.cart).length > MAX_JSON_BYTES) return { error: 'BAD_CART' };
    // Pages opened before versions existed: whose cart it is cannot be known
    if (!('expectedCartVersion' in body)) return { error: 'CART_VERSION_REQUIRED' };
    out.cart = body.cart;
  }
  if ('expectedCartVersion' in body) {
    if (!('cart' in body) || typeof body.expectedCartVersion !== 'string' || !CART_VERSION_RE.test(body.expectedCartVersion)) return { error: 'BAD_CART' };
    out.expectedCartVersion = body.expectedCartVersion;
  }
  if ('cartOperationId' in body) {
    if (!('expectedCartVersion' in body) || typeof body.cartOperationId !== 'string' || !CART_OPERATION_RE.test(body.cartOperationId)) return { error: 'BAD_CART' };
    out.cartOperationId = body.cartOperationId;
  }
  if ('favorites' in body && 'guestFavorites' in body) return { error: 'BAD_FAVORITES' };
  for (const field of ['favorites', 'guestFavorites']) {
    if (!(field in body)) continue;
    const f = body[field];
    if (!Array.isArray(f) || f.length > MAX_FAVORITES) return { error: 'BAD_FAVORITES' };
    if (f.some(x => !((typeof x === 'string' && x.length > 0 && x.length <= 64) || Number.isInteger(x)))) return { error: 'BAD_FAVORITES' };
    out[field] = [...new Set(f.map(String))];
  }
  if ('phone' in body) {
    const p = typeof body.phone === 'string' ? body.phone.replace(/[\s()-]/g, '') : '';
    if (!PHONE_RE.test(p)) return { error: 'BAD_PHONE' };
    out.phone = p;
  }
  if ('referredBy' in body) {
    const c = typeof body.referredBy === 'string' ? body.referredBy.trim() : '';
    if (!c || c.length > 64) return { error: 'BAD_REFERRAL' };
    out.referred_by = c;
  }
  return { patch: out };
}


// Both order endpoints expose the same owner projection. Keep all current
// order fields except status-link and checkout attempt hashes.
const SERVER_ONLY_ORDER_FIELDS = new Set([
  'status_token_hash', 'checkout_attempt_key_hash', 'checkout_request_hash'
]);

export function ownerOrder(order) {
  return Object.fromEntries(Object.entries(order).filter(([field]) => !SERVER_ONLY_ORDER_FIELDS.has(field)));
}

const PUBLIC_ORDER_FIELDS = ['order_number', 'status', 'subtotal', 'delivery_fee', 'bonus_discount', 'bonus_points_used', 'total', 'payment_method', 'created_at'];

// Anyone who only knows the order number: the number and the status, nothing
// about what was bought, for how much or how it was paid
export function statusOnlyOrder(o) {
  return { order_number: o.order_number ?? null, status: o.status ?? null };
}

export function publicOrder(o) {
  const out = {};
  for (const k of PUBLIC_ORDER_FIELDS) out[k] = o[k] ?? null;
  out.items = Array.isArray(o.items)
    ? o.items.map(i => ({ productName: i?.productName ?? i?.name ?? null, quantity: i?.quantity ?? null, price: i?.price ?? null, image: i?.image ?? null }))
    : [];
  return out;
}
