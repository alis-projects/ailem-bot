// @vitest-environment node
// POST /api/orders (app/api/orders/route.js): customer orders are priced and
// stored on the server; client amounts are never used. In-memory tables stand
// in for the service-role Supabase client.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

const m = vi.hoisted(() => ({ db: {}, failInsert: null }));

vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({
    // Stand-ins for the SQL functions in add-order-bonus-reservation.sql
    rpc(name, args) {
      if (name === 'expire_unpaid_orders') return Promise.resolve({ data: 0, error: null });
      if (name === 'cart_bonus_balance') {
        const user = m.db.users.find(row => row.id === args.p_user_id);
        return Promise.resolve({ data: user?.bonus_points ?? null, error: null });
      }
      if (name !== 'create_customer_order' && name !== 'create_customer_order_once') return Promise.resolve({ data: null, error: { message: `unknown rpc ${name}` } });
      if (m.failInsert) return Promise.resolve({ data: null, error: m.failInsert });
      const o = structuredClone(args.p_order);
      if (name === 'create_customer_order_once') {
        const previous = m.db.orders.find(order => order.checkout_attempt_key_hash === o.checkout_attempt_key_hash);
        if (previous) return Promise.resolve({ data: { result: previous.checkout_request_hash === o.checkout_request_hash
          ? 'replay' : 'attempt_conflict' }, error: null });
      }
      const points = o.bonus_points_used || 0;
      if (points > 0) {
        const u = m.db.users.find(x => x.id === o.user_id);
        if (!u || u.bonus_points < points) return Promise.resolve({ data: { result: 'insufficient_bonus', balance: u?.bonus_points ?? 0 }, error: null });
        u.bonus_points -= points;
      }
      m.db.orders.push({ ...o, bonus_reserved: points, bonus_reservation: points > 0 ? 'held' : null });
      return Promise.resolve({ data: { result: 'created' }, error: null });
    },
    from(table) {
      const q = { filters: [], single: false };
      const rows = () => (m.db[table] || []).filter(r => q.filters.every(f => f(r)));
      const chain = {
        select() { return chain; },
        eq(k, v) { q.filters.push(r => r[k] === v); return chain; },
        in(k, vs) { q.filters.push(r => vs.includes(r[k])); return chain; },
        maybeSingle() { const r = rows(); return Promise.resolve({ data: structuredClone(r[0] || null), error: null }); },
        insert(newRows) {
          if (m.failInsert) return Promise.resolve({ error: m.failInsert });
          m.db[table].push(...structuredClone(newRows));
          return Promise.resolve({ error: null });
        },
        then(resolve, reject) { return Promise.resolve({ data: structuredClone(rows()), error: null }).then(resolve, reject); }
      };
      return chain;
    }
  })
}));

import { GET, POST } from '../../app/api/orders/route';
import { SESSION_COOKIE, signSession } from '../lib/customerSession';
import { pageOf } from './helpers/customerPage';

const SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.CUSTOMER_SESSION_SECRET = SECRET;
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';

const USER = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';
const sessionFor = (uid, tid, secret = SECRET, now) => `${SESSION_COOKIE}=${signSession({ uid, tid }, secret, now)}`;
const MY_SESSION = () => sessionFor(USER, '555');
const P1 = '00000000-0000-4000-8000-000000000001';
const P2 = '00000000-0000-4000-8000-000000000002';
const P3 = '00000000-0000-4000-8000-000000000003';
let ip = 0;

const post = async (body, cookie = MY_SESSION(), attemptKey) => {
  const res = await POST(new Request('http://localhost/api/orders', {
    method: 'POST',
    // a different client per request keeps the rate limiter out of the way
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.0.0.${++ip}`, ...pageOf(cookie),
      ...(attemptKey !== undefined ? { 'Idempotency-Key': attemptKey } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  }));
  return { status: res.status, json: await res.json() };
};

const request = (over = {}) => ({
  account: 'user',
  items: [{ productId: P1, quantity: 2 }],
  delivery: { courier: "O'zi olib ketish", fullName: 'Test Xaridor', phone: '+998 90 000 00 00' },
  useBonusPoints: false,
  ...over
});

beforeEach(() => {
  m.failInsert = null;
  m.db = {
    products: [
      { id: P1, name: 'Choyshab', price: 100000, visible: true, variants: [], volume_pricing: null, weight: 1.2, image: 'p1.jpg', stock: 50 },
      { id: P2, name: 'Sochiq', price: 50000, original_price: 60000, visible: true, weight: 0.4, image: 'p2.jpg', volume_pricing: null,
        variants: [{ color: 'Oq', size: 'Katta', price: 70000, stock: 5, volume_pricing: [{ min_qty: 2, max_qty: null, price: 65000 }] }] },
      { id: P3, name: 'Yashirin', price: 10000, visible: false, variants: [] }
    ],
    pickup_points: [
      { id: 7, courier_service: 'UzPost', state: 'Samarqand viloyat', city: 'Samarqand', address: 'Registon 1', name: 'UzPost 1', active: true },
      { id: 8, courier_service: 'UzPost', state: 'Toshkent viloyat', city: 'Chirchiq', address: 'X', name: 'Off', active: false }
    ],
    shipping_rates: [{ courier: 'UzPost', state: 'Samarqand viloyat', first_kg: 15000, additional_kg: 3000, payment_type: 'prepaid' }],
    app_settings: [{ id: 1, bonus_config: { purchaseBonus: 1 } }],
    users: [
      { id: USER, name: 'DB Name', phone: '+998900000000', telegram_id: 555, bonus_points: 15000 },
      { id: OTHER, name: 'Other', phone: '+998911111111', telegram_id: 777, bonus_points: 900000 }
    ],
    orders: []
  };
});

describe('POST /api/orders', () => {
  test('replays a committed checkout attempt with its original total and status token after the balance changes', async () => {
    const key = randomUUID();
    const body = request({ mode: 'create', expectedTotal: 185000, useBonusPoints: true });
    const first = await post(body, MY_SESSION(), key);
    expect(first.status).toBe(201);
    expect(first.json.order).toMatchObject({ status: 'pending', total: 185000, bonusPointsUsed: 15000, statusToken: expect.any(String) });
    expect(m.db.users[0].bonus_points).toBe(0);
    m.db.products[0].visible = false;
    expect(await post(body, MY_SESSION(), key)).toEqual({ status: 200, json: first.json });
    expect(m.db.orders).toHaveLength(1);
    expect(m.db.orders[0].bonus_reserved).toBe(15000);
  });

  test.each(['approved', 'rejected'])('a replay returns the current %s status of the original order', async status => {
    const key = randomUUID();
    const body = request({ mode: 'create', expectedTotal: 200000 });
    const first = await post(body, MY_SESSION(), key);
    expect(first.status).toBe(201);
    m.db.orders[0].status = status;
    expect(await post(body, MY_SESSION(), key)).toEqual({
      status: 200,
      json: { order: { ...first.json.order, status } },
    });
    expect(m.db.orders).toHaveLength(1);
  });

  test('concurrent creates with the same key reserve once and return the same order', async () => {
    const key = randomUUID();
    const body = request({ mode: 'create', expectedTotal: 185000, useBonusPoints: true });
    const [first, second] = await Promise.all([post(body, MY_SESSION(), key), post(body, MY_SESSION(), key)]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    expect(second.json).toEqual(first.json);
    expect(m.db.orders).toHaveLength(1);
    expect(m.db.users[0].bonus_points).toBe(0);
  });

  test('a changed cart or a different signed-in customer cannot reuse the committed attempt', async () => {
    const key = randomUUID();
    const body = request({ mode: 'create', expectedTotal: 200000 });
    expect((await post(body, MY_SESSION(), key)).status).toBe(201);
    for (const result of [
      await post({ ...body, items: [{ productId: P1, quantity: 1 }] }, MY_SESSION(), key),
      await post(body, sessionFor(OTHER, '777'), key),
    ]) {
      expect(result.status).toBe(409);
      expect(result.json.error).toBe('CHECKOUT_ATTEMPT_CONFLICT');
      expect(result.json).not.toHaveProperty('order');
    }
    expect((await post(body, '', key)).status).toBe(401);
    expect((await post(body, MY_SESSION(), 'invalid')).status).toBe(400);
    expect(m.db.orders).toHaveLength(1);
  });

  test('quote prices from the database and stores nothing', async () => {
    const r = await post({ ...request(), mode: 'quote' });
    expect(r.status).toBe(200);
    expect(r.json.quote).toMatchObject({ subtotal: 200000, deliveryFee: 0, total: 200000 });
    expect(m.db.orders).toHaveLength(0);
  });

  test('create stores the server-computed amounts and returns the ids for Payme', async () => {
    const r = await post({ ...request(), mode: 'create', expectedTotal: 200000 });
    expect(r.status).toBe(201);
    expect(m.db.orders).toHaveLength(1);
    const o = m.db.orders[0];
    expect(o).toMatchObject({
      order_number: r.json.order.orderNumber, payme_order_id: r.json.order.paymeOrderId,
      user_id: USER, user_telegram_id: '555', user_name: 'DB Name', status: 'pending', payment_method: 'payme',
      subtotal: 200000, delivery_fee: 0, bonus_discount: 0, bonus_points_used: 0, total: 200000, shipping_payment_type: 'prepaid'
    });
    expect(o.items).toEqual([{ productId: P1, productName: 'Choyshab', price: 100000, basePrice: 100000, variantPrice: null, quantity: 2, color: null, size: null, image: 'p1.jpg' }]);
    expect(o.delivery_info).toMatchObject({ type: 'self_pickup', payme_order_id: o.payme_order_id, fullName: 'Test Xaridor' });
    expect(r.json.order.orderNumber).toMatch(/^ORD-\d+-\d+$/);
    expect(r.json.order.paymeOrderId).toMatch(/^\d{16}$/);
  });

  test('a wrong expected total is refused with the server quote, and nothing is stored', async () => {
    const r = await post({ ...request(), mode: 'create', expectedTotal: 1000 });
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('TOTAL_MISMATCH');
    expect(r.json.quote.total).toBe(200000);
    expect(m.db.orders).toHaveLength(0);
    for (const expectedTotal of [undefined, null, 'abc', 199999.99]) {
      expect((await post({ ...request(), mode: 'create', expectedTotal })).status).toBe(409);
    }
    expect(m.db.orders).toHaveLength(0);
  });

  test('a quantity above live stock is refused (409 OUT_OF_STOCK) on quote and create, and nothing is stored', async () => {
    m.db.products[0].stock = 1;
    for (const mode of ['quote', 'create']) {
      const r = await post({ ...request(), mode, expectedTotal: 200000 });
      expect(r.status).toBe(409);
      expect(r.json).toMatchObject({ error: 'OUT_OF_STOCK', details: { items: [{ productId: P1, requested: 2, available: 1 }] } });
      expect(r.json.message).toContain('Choyshab');
    }
    expect(m.db.orders).toHaveLength(0);
    // variant products use the variant's stock
    const v = await post({ ...request(), items: [{ productId: P2, color: 'Oq', size: 'Katta', quantity: 6 }], mode: 'quote' });
    expect(v.status).toBe(409);
    expect(v.json.details.items[0]).toMatchObject({ productId: P2, color: 'Oq', size: 'Katta', requested: 6, available: 5 });
  });

  test('client-sent prices and totals are ignored', async () => {
    const body = { ...request({ items: [{ productId: P1, quantity: 2, price: 1 }] }), mode: 'create', expectedTotal: 200000, total: 1, subtotal: 1, deliveryFee: 0, bonusDiscount: 199999 };
    const r = await post(body);
    expect(r.status).toBe(201);
    expect(m.db.orders[0].total).toBe(200000);
  });

  test('regular variant price + bonus (capped by the DB balance) + prepaid pickup point delivery', async () => {
    const req = request({
      items: [{ productId: P2, color: 'Oq', size: 'Katta', quantity: 2 }],
      delivery: { courier: 'UzPost', pickupPointId: 7, state: 'Tashkent', fullName: 'Test Xaridor', phone: '+998 90 000 00 00' },
      useBonusPoints: true
    });
    const quote = (await post({ ...req, mode: 'quote' })).json.quote;
    // 2 x 70 000 = 140 000; bonus min(15 000 DB balance, 20% = 28 000);
    // weight 2 x 0.4 = 0.8 kg -> first kg 15 000 of the pickup point's state (not the sent one)
    expect(quote).toMatchObject({ subtotal: 140000, bonusPointsUsed: 15000, bonusDiscount: 15000, deliveryFee: 15000, total: 140000 });
    const r = await post({ ...req, mode: 'create', expectedTotal: quote.total });
    expect(r.status).toBe(201);
    expect(m.db.orders[0]).toMatchObject({ total: 140000, bonus_points_used: 15000 });
    expect(m.db.orders[0].items[0]).toMatchObject({ price: 70000, variantPrice: 70000, color: 'Oq', size: 'Katta' });
    expect(m.db.orders[0].delivery_info).toMatchObject({ type: 'pickup', state: 'Samarqand viloyat', pickupPoint: { id: 7 } });
  });

  test('uses the tariff for the point even when the region case differs; refuses an order if that tariff disappears', async () => {
    m.db.pickup_points[0].state = 'JIzzax viloyat';
    m.db.shipping_rates[0].state = 'Jizzax viloyat';
    const req = request({ delivery: { ...request().delivery, courier: 'UzPost', pickupPointId: 7 } });
    const quote = await post({ ...req, mode: 'quote' });
    expect(quote.json.quote).toMatchObject({ deliveryFee: 21000, shippingPaymentType: 'prepaid', total: 221000 });
    m.db.shipping_rates = [];
    for (const mode of ['quote', 'create']) {
      const result = await post({ ...req, mode, expectedTotal: quote.json.quote.total });
      expect(result.status).toBe(409);
      expect(result.json.error).toBe('DELIVERY_RATE_UNAVAILABLE');
    }
    expect(m.db.orders).toHaveLength(0);
  });

  test('stores new BTS orders as postpaid with only the goods in the payable amount', async () => {
    const delivery = { ...request().delivery, courier: 'BTS', address: 'Test manzili' };
    const result = await post({ ...request({ delivery }), mode: 'create', expectedTotal: 200000 });
    expect(result.status).toBe(201);
    expect(m.db.orders[0]).toMatchObject({ delivery_fee: 0, shipping_payment_type: 'postpaid', total: 200000 });
  });

  test('quotes and stores an active BTS branch from the database without charging delivery', async () => {
    const branch = {
      id: randomUUID(), courier_service: 'BTS', state: 'Samarqand',
      city: 'Urgut', name: 'BTS Urgut', address: 'Navoiy 5', active: true
    };
    m.db.pickup_points.push(branch);
    const delivery = { ...request().delivery, courier: 'BTS', pickupPointId: branch.id };
    const quote = await post({ ...request({ delivery }), mode: 'quote' });
    expect(quote.status).toBe(200);
    expect(quote.json.quote).toMatchObject({ deliveryFee: 0, shippingPaymentType: 'postpaid', total: 200000 });
    const order = await post({
      ...request({ delivery: { ...delivery, address: 'Old address', state: 'Other' } }),
      mode: 'create',
      expectedTotal: quote.json.quote.total
    });
    expect(order.status).toBe(201);
    expect(m.db.orders[0]).toMatchObject({
      delivery_fee: 0, shipping_payment_type: 'postpaid', total: 200000,
      delivery_info: {
        type: 'bts_delivery', address: branch.address, state: branch.state, city: branch.city,
        pickupPoint: { id: branch.id, name: branch.name }
      }
    });

    branch.active = false;
    for (const invalidPointId of [branch.id, 'bad-id', randomUUID()]) {
      const result = await post({ ...request({ delivery: { ...delivery, pickupPointId: invalidPointId } }), mode: 'quote' });
      expect([result.status, result.json.error]).toEqual([400, 'BAD_DELIVERY']);
    }
    branch.active = true;
    branch.courier_service = 'UzPost';
    const result = await post({ ...request({ delivery }), mode: 'create', expectedTotal: 200000 });
    expect([result.status, result.json.error]).toEqual([400, 'BAD_DELIVERY']);
    expect(m.db.orders).toHaveLength(1);
  });

  test('refuses hidden products, unknown users, inactive or mismatched pickup points and bad bodies', async () => {
    const cases = [
      [{ ...request({ items: [{ productId: P3, quantity: 1 }] }), mode: 'quote' }, 'PRODUCT_UNAVAILABLE'],
      [{ ...request({ account: 'admin' }), mode: 'quote' }, 'BAD_REQUEST'],
      [{ ...request({ account: undefined }), mode: 'quote' }, 'BAD_REQUEST'],
      [{ ...request({ delivery: { courier: 'UzPost', pickupPointId: 8, fullName: 'A', phone: '1' } }), mode: 'quote' }, 'BAD_DELIVERY'],
      [{ ...request({ delivery: { courier: 'EMU', pickupPointId: 7, fullName: 'A', phone: '1' } }), mode: 'quote' }, 'BAD_DELIVERY'],
      [{ ...request({ delivery: { courier: 'Yandex', district: 'Nowhere', address: 'x', fullName: 'A', phone: '1' } }), mode: 'quote' }, 'BAD_DELIVERY'],
      [{ ...request(), mode: 'other' }, 'BAD_REQUEST'],
      ['{not json', 'BAD_REQUEST']
    ];
    for (const [body, code] of cases) {
      const r = await post(body);
      expect([r.status, r.json.error]).toEqual([400, code]);
    }
    expect(m.db.orders).toHaveLength(0);
  });

  test('guest order: no bonus discount and a server-generated guest id, even with ids or a session in the request', async () => {
    const body = { ...request({ account: 'guest', userId: USER, useBonusPoints: true }), mode: 'create', expectedTotal: 200000 };
    const r = await post(body, null);
    expect(r.status).toBe(201);
    const o = m.db.orders[0];
    expect(o.user_id).toMatch(/^guest-[0-9a-f-]{36}$/);
    expect(o).toMatchObject({ bonus_points_used: 0, bonus_discount: 0, total: 200000, user_telegram_id: null, user_name: 'Test Xaridor' });
  });

  test('account user requires a valid session: none, forged, expired or stale sessions are refused', async () => {
    const cases = [
      null,
      `${SESSION_COOKIE}=garbage`,
      sessionFor(USER, '555', 'another-secret-'.padEnd(48, 'y')),
      sessionFor(USER, '555', SECRET, Date.now() - 31 * 24 * 3600 * 1000),
      sessionFor(USER, '999'),                                  // Telegram id no longer matches the row
      sessionFor('00000000-0000-4000-8000-0000000000ff', '1')  // user row does not exist
    ];
    for (const cookie of cases) {
      const r = await post({ ...request(), mode: 'create', expectedTotal: 200000 }, cookie);
      expect([r.status, r.json.error]).toEqual([401, 'SESSION_REQUIRED']);
    }
    expect(m.db.orders).toHaveLength(0);
  });

  test('a customer deleted after session verification cannot create a keyless order', async () => {
    m.failInsert = { code: '23503', message: 'order_customer_missing' };
    const response = await post({ ...request(), mode: 'create', expectedTotal: 200000 });
    expect([response.status, response.json.error]).toEqual([401, 'SESSION_REQUIRED']);
    expect(m.db.orders).toHaveLength(0);
  });

  test("another user's balance cannot be used: the id in the body is ignored, the session decides", async () => {
    const req = request({ userId: OTHER, user_id: OTHER, useBonusPoints: true });
    const quote = (await post({ ...req, mode: 'quote' })).json.quote;
    // own balance 15 000 (20% cap would allow 40 000); OTHER has 900 000
    expect(quote).toMatchObject({ account: 'user', bonusPointsUsed: 15000, total: 185000 });
    const r = await post({ ...req, mode: 'create', expectedTotal: 185000 });
    expect(r.status).toBe(201);
    expect(m.db.orders[0]).toMatchObject({ user_id: USER, user_telegram_id: '555', bonus_points_used: 15000 });
  });

  test('the signed-in buyer spends only their own balance; OTHER with their own session spends theirs', async () => {
    const r = await post({ ...request({ useBonusPoints: true }), mode: 'quote' }, sessionFor(OTHER, '777'));
    expect(r.json.quote).toMatchObject({ bonusPointsUsed: 40000, bonusDiscount: 40000, total: 160000 });
  });

  test('GET reports configuration presence only', async () => {
    const res = await GET();
    expect(await res.json()).toEqual({ ok: true, serviceRole: true, sessionSecret: true });
  });

  test('a failed insert is reported as an error', async () => {
    m.failInsert = { code: '42501', message: 'denied' };
    const r = await post({ ...request(), mode: 'create', expectedTotal: 200000 });
    expect(r.status).toBe(500);
  });

  test('bonus points are reserved with the order; a second order on the same balance is re-priced (409)', async () => {
    const req = request({ useBonusPoints: true });
    const quote = (await post({ ...req, mode: 'quote' })).json.quote;
    expect(quote).toMatchObject({ bonusPointsUsed: 15000, total: 185000 });
    // both orders were quoted against the same 15 000 balance
    const first = await post({ ...req, mode: 'create', expectedTotal: 185000 });
    const second = await post({ ...req, mode: 'create', expectedTotal: 185000 });
    expect(first.status).toBe(201);
    expect(m.db.orders[0]).toMatchObject({ bonus_reserved: 15000, bonus_reservation: 'held' });
    expect(m.db.users[0].bonus_points).toBe(0);
    expect(second.status).toBe(409);
    expect(second.json).toMatchObject({ error: 'TOTAL_MISMATCH', quote: { bonusPointsUsed: 0, total: 200000 } });
    expect(m.db.orders).toHaveLength(1);
  });
});
