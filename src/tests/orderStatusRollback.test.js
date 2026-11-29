// @vitest-environment node
// Rollback variant of #45: /api/orders/status without a status token.
// Strangers (and guests) get the order number and status only; the signed-in
// owner gets the whole order; a token header changes nothing.
import { beforeEach, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ row: null, sessionUser: null }));
vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({
    from: () => { const q = { select: () => q, limit: () => q, eq: () => q, maybeSingle: async () => ({ data: m.row, error: null }) }; return q; }
  })
}));
vi.mock('../lib/customerSession', () => ({ getSessionUser: async () => m.sessionUser }));
import { GET } from '../../app/api/orders/status/route';

const ORDER = { id: '6f1c2f7e-1111-4222-8333-944444444444', order_number: 'ORD-1795960000000-123', user_id: 'u-1', status: 'approved', total: 200000, payment_method: 'payme', items: [{ productName: 'Choyshab', quantity: 2 }], delivery_info: { phone: '+998901234567' }, status_token_hash: 'a'.repeat(64) };
let n = 0;
const call = async (headers = {}) => {
  const res = await GET(new Request(`http://localhost/api/orders/status?ref=${ORDER.order_number}`, { headers: { 'x-forwarded-for': `10.2.0.${++n % 250}`, ...headers } }));
  return res.json();
};
beforeEach(() => { m.row = { ...ORDER }; m.sessionUser = null; });

test('stranger, guest, any token: number and status only', async () => {
  for (const h of [{}, { 'x-order-token': 'vEa4Cx-QplpP3PEvicph-Ne6jyc7lG0LNbqrnYLxEuc' }]) {
    expect(await call(h)).toEqual({ order: { order_number: ORDER.order_number, status: 'approved' }, access: 'public' });
  }
  m.sessionUser = { id: 'u-2' };
  expect((await call()).access).toBe('public');
});

test('signed-in owner: whole order without the token hash', async () => {
  m.sessionUser = { id: 'u-1' };
  const r = await call();
  expect(r.access).toBe('owner');
  expect(r.order).toMatchObject({ total: 200000, payment_method: 'payme', delivery_info: ORDER.delivery_info });
  expect(r.order.status_token_hash).toBeUndefined();
});
