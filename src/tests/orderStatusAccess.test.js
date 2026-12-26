// @vitest-environment node
// /api/orders/status: by the order number alone only the number and status;
// the buyer (session owner or holder of the order's status token, also a
// guest) still sees the result of the payment.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { newStatusToken, statusTokenMatches, hashStatusToken } from '../lib/orderStatusToken';

const m = vi.hoisted(() => ({ row: null, sessionUser: null }));
vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({
    from: () => {
      const q = { select: () => q, limit: () => q, eq: () => q, maybeSingle: async () => ({ data: m.row, error: null }) };
      return q;
    }
  })
}));
vi.mock('../lib/customerSession', () => ({ getSessionUser: async () => m.sessionUser }));
import { GET } from '../../app/api/orders/status/route';

const tok = newStatusToken();
const ORDER = {
  id: '6f1c2f7e-1111-4222-8333-944444444444', order_number: 'ORD-1795960000000-123', user_id: 'guest-aaaa', status: 'approved',
  subtotal: 200000, delivery_fee: 0, bonus_discount: 0, bonus_points_used: 0, total: 200000, payment_method: 'payme',
  created_at: '2026-11-29T10:00:00Z', items: [{ productName: 'Choyshab', quantity: 2, price: 100000, image: 'x' }],
  delivery_info: { fullName: 'Ism Familiya', phone: '+998901234567', address: 'Manzil' }, user_phone: '+998901234567',
  status_token_hash: tok.hash
};
let n = 0;
const call = async ({ ref = ORDER.order_number, token, shown } = {}) => {
  const headers = { 'x-forwarded-for': `10.1.0.${++n % 250}` };
  if (token !== undefined) headers['x-order-token'] = token;
  if (shown) headers['x-ailem-customer'] = shown; // the customer the page shows
  const res = await GET(new Request(`http://localhost/api/orders/status?ref=${encodeURIComponent(ref)}`, { headers }));
  return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
};

beforeEach(() => { m.row = { ...ORDER }; m.sessionUser = null; });

describe('status token', () => {
  test('random, only the hash is stored, compared safely', () => {
    const a = newStatusToken(); const b = newStatusToken();
    expect(a.token).not.toBe(b.token);
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.hash).toBe(hashStatusToken(a.token));
    expect(a.hash).not.toContain(a.token);
    expect(statusTokenMatches(a.token, a.hash)).toBe(true);
    expect(statusTokenMatches(b.token, a.hash)).toBe(false);
    for (const bad of [null, undefined, '', 'short', a.hash, `${a.token}!`]) expect(statusTokenMatches(bad, a.hash)).toBe(false);
    expect(statusTokenMatches(a.token, null)).toBe(false); // older orders have no hash
  });
});

describe('GET /api/orders/status', () => {
  test('a stranger with only the order number: number and status, nothing else', async () => {
    for (const r of [await call(), await call({ ref: ORDER.id }), await call({ token: newStatusToken().token }), await call({ token: 'garbage' })]) {
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ order: { order_number: ORDER.order_number, status: 'approved' }, access: 'public' });
      expect(r.cache).toBe('no-store');
    }
  });

  test('older orders without a token: also number and status only', async () => {
    m.row = { ...ORDER, status_token_hash: null };
    expect((await call({ token: tok.token })).body).toEqual({ order: { order_number: ORDER.order_number, status: 'approved' }, access: 'public' });
  });

  test('the buyer with the order token (guest, any browser): result with amounts and items, no delivery details', async () => {
    const r = await call({ token: tok.token });
    expect(r.body.access).toBe('token');
    expect(r.body.order).toMatchObject({ order_number: ORDER.order_number, status: 'approved', total: 200000, payment_method: 'payme' });
    expect(r.body.order.items).toEqual([{ productName: 'Choyshab', quantity: 2, price: 100000, image: 'x' }]);
    const text = JSON.stringify(r.body);
    for (const secret of ['+998901234567', 'Ism Familiya', 'Manzil', 'guest-aaaa', tok.hash]) expect(text).not.toContain(secret);
  });

  test('the signed-in owner: whole order, never the token hash', async () => {
    m.row = { ...ORDER, user_id: 'u-1' };
    m.sessionUser = { id: 'u-1' };
    const r = await call({ shown: 'u-1' });
    expect(r.body.access).toBe('owner');
    expect(r.body.order).toMatchObject({ id: ORDER.id, total: 200000, delivery_info: ORDER.delivery_info });
    expect(r.body.order.status_token_hash).toBeUndefined();
  });

  test('another signed-in customer: number and status only', async () => {
    m.row = { ...ORDER, user_id: 'u-1' };
    m.sessionUser = { id: 'u-2' };
    expect((await call({ shown: 'u-2' })).body.access).toBe('public');
  });

  test('unknown or malformed ref → 404', async () => {
    m.row = null;
    expect((await call()).status).toBe(404);
    expect((await call({ ref: '../x' })).status).toBe(404);
  });
});
