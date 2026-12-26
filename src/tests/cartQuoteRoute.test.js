// @vitest-environment node
// POST /api/cart/quote: read-only, and for a valid cart the same amounts as
// POST /api/orders (quote). In-memory tables stand in for Supabase; every
// write and RPC is recorded.
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => {
  const m = { db: {}, calls: [], hooks: {} };
  const stale = (o) => o.bonus_reservation === 'held' && o.status === 'pending' && !o.fulfilled_at
    && Date.parse(o.created_at) < Date.now() - 24 * 3600 * 1000 && (o.payme_state || 0) !== 1 && o.click_trans_id == null;
  // stand-in for expire_unpaid_orders() (add-order-bonus-reservation.sql): reject + release
  m.expire = () => {
    for (const o of m.db.orders) {
      if (!stale(o)) continue;
      o.status = 'rejected';
      o.bonus_reservation = 'released';
      const u = m.db.users.find(x => x.id === o.user_id);
      if (u) u.bonus_points += o.bonus_reserved;
    }
  };
  // stand-in for cart_bonus_balance() (add-cart-bonus-balance.sql): one statement, one snapshot
  m.cartBonusBalance = (userId) => {
    const u = m.db.users.find(x => x.id === userId);
    if (!u) return null;
    return Math.max(0, u.bonus_points || 0) + m.db.orders.filter(o => o.user_id === userId && stale(o)).reduce((t, o) => t + Math.max(0, o.bonus_reserved || 0), 0);
  };
  return m;
});

vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({
    rpc(name, args) {
      m.calls.push(`rpc:${name}`);
      if (name === 'expire_unpaid_orders') {
        m.expire();
        return Promise.resolve({ data: 0, error: null });
      }
      if (name === 'cart_bonus_balance') {
        m.hooks.beforeBalance?.();
        const data = m.cartBonusBalance(args.p_user_id);
        m.hooks.afterBalance?.();
        return Promise.resolve({ data, error: null });
      }
      if (name === 'create_customer_order') return Promise.resolve({ data: { result: 'created' }, error: null });
      return Promise.resolve({ data: null, error: { message: `unexpected rpc ${name}` } });
    },
    from(table) {
      const filters = [];
      const rows = () => (m.db[table] || []).filter(r => filters.every(f => f(r)));
      const write = (op) => () => { m.calls.push(`${op}:${table}`); return Promise.resolve({ error: null }); };
      const chain = {
        select() { return chain; },
        eq(k, v) { filters.push(r => r[k] === v); return chain; },
        in(k, vs) { filters.push(r => vs.includes(r[k])); return chain; },
        lt(k, v) { filters.push(r => r[k] < v); return chain; },
        maybeSingle() {
          const data = structuredClone(rows()[0] || null);
          if (table === 'users') m.hooks.afterUserRead?.();
          return Promise.resolve({ data, error: null });
        },
        insert: write('insert'), update: write('update'), upsert: write('upsert'), delete: write('delete'),
        then(resolve, reject) { return Promise.resolve({ data: structuredClone(rows()), error: null }).then(resolve, reject); }
      };
      return chain;
    }
  })
}));

import { POST as cartQuote } from '../../app/api/cart/quote/route';
import { POST as orders } from '../../app/api/orders/route';
import { SESSION_COOKIE, signSession } from '../lib/customerSession';
import { pageOf } from './helpers/customerPage';

const SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.CUSTOMER_SESSION_SECRET = SECRET;
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';

const USER = '00000000-0000-4000-8000-0000000000a1';
const P1 = '00000000-0000-4000-8000-000000000001';
const P2 = '00000000-0000-4000-8000-000000000002';
const P3 = '00000000-0000-4000-8000-000000000003';
const COOKIE = `${SESSION_COOKIE}=${signSession({ uid: USER, tid: '555' }, SECRET)}`;
let ip = 0;

const call = async (handler, url, body, cookie = COOKIE) => {
  const res = await handler(new Request(`http://localhost${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.1.0.${++ip}`, ...pageOf(cookie) },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  }));
  return { status: res.status, json: await res.json() };
};
const CONTACT = { fullName: 'Test Xaridor', phone: '+998 90 000 00 00' };
const cart = (over = {}) => ({ account: 'user', items: [{ productId: P1, quantity: 2 }], delivery: { courier: "O'zi olib ketish", ...CONTACT }, useBonusPoints: false, ...over });
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();

beforeEach(() => {
  m.calls = [];
  m.hooks = {};
  m.db = {
    products: [
      { id: P1, name: 'Choyshab', price: 100000, visible: true, variants: [], volume_pricing: [{ min_qty: 2, max_qty: null, price: 90000 }], weight: 1.2, image: 'p1.jpg', stock: 50 },
      { id: P2, name: 'Sochiq', price: 50000, visible: true, weight: 0.4, image: 'p2.jpg', volume_pricing: null,
        variants: [{ variant_id: 'v1', color: 'Oq', size: 'Katta', price: 70000, stock: 5, volume_pricing: [{ min_qty: 2, max_qty: null, price: 65000 }] }] },
      { id: P3, name: 'Yashirin', price: 10000, visible: false, variants: [] }
    ],
    pickup_points: [
      { id: 7, courier_service: 'UzPost', state: 'Samarqand viloyat', city: 'Samarqand', address: 'Registon 1', name: 'UzPost 1', active: true },
      { id: 8, courier_service: 'UzPost', state: 'Toshkent viloyat', city: 'Chirchiq', address: 'X', name: 'Off', active: false }
    ],
    shipping_rates: [{ courier: 'UzPost', state: 'Samarqand viloyat', first_kg: 15000, additional_kg: 3000, payment_type: 'prepaid' }],
    app_settings: [{ id: 1, bonus_config: { purchaseBonus: 1 } }],
    users: [{ id: USER, name: 'DB Name', phone: '+998900000000', telegram_id: 555, bonus_points: 15000 }],
    orders: []
  };
});

// the only call the cart quote makes besides SELECTs is the read-only cart_bonus_balance
const noWrites = () => expect(m.calls.filter(c => c !== 'rpc:cart_bonus_balance')).toEqual([]);

describe('POST /api/cart/quote', () => {
  test('is read-only: only the read-only balance function, no insert/update/upsert/delete', async () => {
    m.db.orders.push({ id: 'o1', user_id: USER, status: 'pending', bonus_reservation: 'held', bonus_reserved: 500, created_at: hoursAgo(30) });
    const before = structuredClone(m.db);
    for (const body of [cart(), cart({ useBonusPoints: true }), cart({ items: [{ productId: P2, variantId: 'v1', quantity: 9 }] }), cart({ delivery: { courier: 'UzPost', pickupPointId: 7 } })]) {
      expect((await call(cartQuote, '/api/cart/quote', body)).status).toBe(200);
    }
    noWrites();
    expect(m.db).toEqual(before);
  });

  test('a valid cart: the same amounts as /api/orders quote', async () => {
    for (const over of [
      {},
      { useBonusPoints: true },
      { items: [{ productId: P1, quantity: 1 }, { productId: P2, variantId: 'v1', quantity: 2 }], delivery: { courier: 'UzPost', pickupPointId: 7, ...CONTACT }, useBonusPoints: true },
      { delivery: { courier: 'Yandex', district: 'Chilonzor', address: 'Uy 1', ...CONTACT } },
      { account: 'guest', useBonusPoints: true }
    ]) {
      const c = await call(cartQuote, '/api/cart/quote', cart(over));
      const o = await call(orders, '/api/orders', { ...cart(over), mode: 'quote' });
      expect(c.status).toBe(200);
      expect(o.status).toBe(200);
      expect(c.json.quote).toMatchObject({ valid: true, problems: [], account: o.json.quote.account });
      expect(c.json.quote.total).toBe(o.json.quote.total);
      expect(c.json.quote.subtotal).toBe(o.json.quote.subtotal);
      expect(c.json.quote.bonus.discount).toBe(o.json.quote.bonusDiscount);
      expect(c.json.quote.bonus.used).toBe(o.json.quote.bonusPointsUsed);
      expect(c.json.quote.delivery.fee).toBe(o.json.quote.deliveryFee);
      expect(c.json.quote.lines.map(l => l.price)).toEqual(o.json.quote.items.map(i => i.price));
    }
  });

  test('cart quote, order quote and create all use regular prices even with saved bulk thresholds', async () => {
    const body = cart({ items: [{ productId: P1, quantity: 2 }, { productId: P2, variantId: 'v1', quantity: 2 }] });
    const c = await call(cartQuote, '/api/cart/quote', body);
    expect(c.json.quote).toMatchObject({ total: 340000, lines: [{ price: 100000, lineTotal: 200000 }, { price: 70000, lineTotal: 140000 }] });
    const quote = await call(orders, '/api/orders', { ...body, mode: 'quote' });
    expect(quote.json.quote).toMatchObject({ total: c.json.quote.total, items: [{ price: 100000 }, { price: 70000 }] });
    const created = await call(orders, '/api/orders', { ...body, mode: 'create', expectedTotal: c.json.quote.total });
    expect(created.status).toBe(201);
    expect(created.json.order).toMatchObject({ total: c.json.quote.total, items: [{ price: 100000 }, { price: 70000 }] });
  });

  test('a padded legacy variant is priced and the order stores its permanent ID', async () => {
    const variant = m.db.products[1].variants[0];
    Object.assign(variant, { color: ' Oq ', size: 'Katta ', volume_pricing: null });
    const body = cart({ items: [{ productId: P2, color: 'oq ', size: ' KATTA', quantity: 2 }] });

    const quoted = await call(cartQuote, '/api/cart/quote', body);
    expect(quoted.status).toBe(200);
    expect(quoted.json.quote).toMatchObject({ valid: true, total: 140000, lines: [{ price: 70000, variantId: 'v1', status: 'ok' }] });
    const created = await call(orders, '/api/orders', { ...body, mode: 'create', expectedTotal: quoted.json.quote.total });
    expect(created.status).toBe(201);
    expect(created.json.order).toMatchObject({ total: 140000, items: [{ price: 70000, variantId: 'v1', color: ' Oq ', size: 'Katta ' }] });

    m.db.products[1].variants.push({ variant_id: 'v2', color: 'Oq', size: 'Katta', stock: 0 });
    const ambiguous = await call(cartQuote, '/api/cart/quote', body);
    expect(ambiguous.json.quote).toMatchObject({ valid: false, total: null, lines: [{ status: 'variant_unavailable' }] });
    const rejected = await call(orders, '/api/orders', { ...body, mode: 'create', expectedTotal: 140000 });
    expect(rejected.status).toBe(400);
    expect(rejected.json.error).toBe('VARIANT_UNAVAILABLE');
    expect(m.calls.filter(call => call === 'rpc:create_customer_order')).toHaveLength(1);
  });

  for (const pointValue of [1, 500]) {
    test(`bonus rate ${pointValue}: fresh and stale balances match /api/orders`, async () => {
      m.db.app_settings[0].bonus_config = { purchaseBonus: 1, pointValue };
      m.db.users[0].bonus_points = 20;
      // Fresh reserves stay held. The old reserve becomes available when an order is created.
      m.db.orders.push(
        { id: 'fresh', user_id: USER, status: 'pending', bonus_reservation: 'held', bonus_reserved: 7, created_at: hoursAgo(2) },
        { id: 'stale', user_id: USER, status: 'pending', bonus_reservation: 'held', bonus_reserved: 30, created_at: hoursAgo(30) },
        { id: 'open-payme', user_id: USER, status: 'pending', bonus_reservation: 'held', bonus_reserved: 1000, created_at: hoursAgo(30), payme_state: 1 }
      );
      const body = cart({ items: [{ productId: P1, quantity: 1 }], useBonusPoints: true });
      const c = await call(cartQuote, '/api/cart/quote', body);
      // the cart quote changed nothing: the stale order is still held
      expect(m.db.orders.find(o => o.id === 'stale').bonus_reservation).toBe('held');
      expect(m.db.users[0].bonus_points).toBe(20);
      expect(c.json.quote.bonus).toMatchObject({ balance: 50, pointValue });

      const o = await call(orders, '/api/orders', { ...body, mode: 'quote' });
      expect(m.db.users[0].bonus_points).toBe(20);
      expect(m.db.orders.find(o => o.id === 'stale').bonus_reservation).toBe('held');
      expect(m.calls).not.toContain('rpc:expire_unpaid_orders');
      expect(c.json.quote.total).toBe(o.json.quote.total);
      expect(c.json.quote.bonus.discount).toBe(o.json.quote.bonusDiscount);
      // 100000 goods: at most 20000 UZS of bonus
      expect(o.json.quote.bonusDiscount).toBe(Math.min(50, Math.floor(20000 / pointValue)) * pointValue);

      const created = await call(orders, '/api/orders', { ...body, mode: 'create', expectedTotal: o.json.quote.total });
      expect(created.status).toBe(201);
      expect(created.json.order.total).toBe(o.json.quote.total);
      expect(m.calls.filter(call => call === 'rpc:expire_unpaid_orders')).toHaveLength(1);
      expect(m.db.orders.find(o => o.id === 'stale').bonus_reservation).toBe('released');
    });
  }

  // Regression: the balance and the held reservations were read by two
  // requests; a reservation released between them showed 20 instead of 50.
  for (const pointValue of [1, 500]) {
    for (const when of ['afterUserRead', 'beforeBalance', 'afterBalance']) {
      test(`bonus rate ${pointValue}: a reservation released ${when} is counted once`, async () => {
        m.db.app_settings[0].bonus_config = { purchaseBonus: 1, pointValue };
        m.db.users[0].bonus_points = 20;
        m.db.orders.push({ id: 'stale', user_id: USER, status: 'pending', bonus_reservation: 'held', bonus_reserved: 30, created_at: hoursAgo(30) });
        let released = false;
        // A concurrent creation runs expire_unpaid_orders() at this moment.
        m.hooks[when] = () => { if (!released) { released = true; m.expire(); } };
        const body = cart({ items: [{ productId: P1, quantity: 1 }], useBonusPoints: true });
        const c = await call(cartQuote, '/api/cart/quote', body);
        expect(released).toBe(true);
        expect(c.json.quote.bonus).toMatchObject({ balance: 50, pointValue });
        noWrites();
        m.hooks = {};
        const o = await call(orders, '/api/orders', { ...body, mode: 'quote' });
        expect(c.json.quote.total).toBe(o.json.quote.total);
        expect(c.json.quote.bonus.discount).toBe(o.json.quote.bonusDiscount);
        expect(c.json.quote.bonus.used).toBe(o.json.quote.bonusPointsUsed);
      });
    }
  }

  test('problems are shown per line; the amount to pay only for a valid order', async () => {
    const r = await call(cartQuote, '/api/cart/quote', cart({ items: [
      { productId: P1, quantity: 1 }, { productId: P3, quantity: 1 }, { productId: P2, variantId: 'v1', quantity: 3 }, { productId: P2, variantId: 'v1', quantity: 3 }
    ] }));
    expect(r.status).toBe(200);
    const q = r.json.quote;
    expect(q.lines.map(l => l.status)).toEqual(['ok', 'unavailable', 'out_of_stock', 'out_of_stock']);
    expect(q.lines[2]).toMatchObject({ requested: 6, available: 5 });
    expect(q.lines[1]).toEqual({ index: 1, productId: P3, quantity: 1, status: 'unavailable', code: 'PRODUCT_UNAVAILABLE', message: expect.any(String) });
    expect(q).toMatchObject({ valid: false, total: null, subtotal: 100000 + 6 * 70000 });
    // /api/orders refuses the same cart with the first of these problems
    const o = await call(orders, '/api/orders', { ...cart({ items: [{ productId: P1, quantity: 1 }, { productId: P3, quantity: 1 }] }), mode: 'quote' });
    expect(o.json.error).toBe(q.problems[0].code);
  });

  test('no delivery yet: goods subtotal, no total; contact is not needed for a price', async () => {
    const none = await call(cartQuote, '/api/cart/quote', { items: [{ productId: P1, quantity: 2 }] });
    expect(none.json.quote).toMatchObject({ subtotal: 200000, delivery: null, valid: false, total: null, problems: [] });
    const point = await call(cartQuote, '/api/cart/quote', { items: [{ productId: P1, quantity: 2 }], delivery: { courier: 'UzPost', pickupPointId: 7 } });
    expect(point.json.quote).toMatchObject({ valid: true, total: 221000, delivery: { courier: 'UzPost', fee: 21000 } });
    const off = await call(cartQuote, '/api/cart/quote', { items: [{ productId: P1, quantity: 2 }], delivery: { courier: 'UzPost', pickupPointId: 8 } });
    expect(off.json.quote).toMatchObject({ valid: false, total: null, delivery: { code: 'BAD_DELIVERY' } });
  });

  test('identity only from the session cookie', async () => {
    const guest = await call(cartQuote, '/api/cart/quote', { items: [{ productId: P1, quantity: 1 }], useBonusPoints: true }, null);
    expect(guest.json.quote).toMatchObject({ account: 'guest', bonus: { balance: 0, used: 0 } });
    expect((await call(cartQuote, '/api/cart/quote', cart(), null)).status).toBe(401);
    const asGuest = await call(cartQuote, '/api/cart/quote', cart({ account: 'guest', useBonusPoints: true }));
    expect(asGuest.json.quote).toMatchObject({ account: 'guest', bonus: { balance: 0 } });
    const omitted = await call(cartQuote, '/api/cart/quote', { items: [{ productId: P1, quantity: 1 }], useBonusPoints: true });
    expect(omitted.json.quote).toMatchObject({ account: 'user', bonus: { balance: 15000, used: 15000 } });
  });

  test('bad requests', async () => {
    expect((await call(cartQuote, '/api/cart/quote', 'not json')).status).toBe(400);
    expect((await call(cartQuote, '/api/cart/quote', { account: 'admin', items: [] })).status).toBe(400);
    expect((await call(cartQuote, '/api/cart/quote', { items: 'x' })).json.error).toBe('EMPTY_CART');
    expect((await call(cartQuote, '/api/cart/quote', { items: Array.from({ length: 51 }, () => ({ productId: P1, quantity: 1 })) })).json.error).toBe('TOO_MANY_LINES');
    const empty = await call(cartQuote, '/api/cart/quote', { items: [] });
    expect(empty.json.quote).toMatchObject({ lines: [], valid: false, total: null });
    noWrites();
  });
});
