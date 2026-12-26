// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GET as listOrders } from '../../app/api/me/orders/route';
import { GET as orderStatus } from '../../app/api/orders/status/route';
import { GET as supportSessions } from '../../app/api/support/sessions/route';
import { SESSION_COOKIE, signSession } from '../lib/customerSession';
import { newStatusToken } from '../lib/orderStatusToken';

const db = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn() }));
vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({ auth: { getUser: db.getUser }, from: db.from }),
}));
vi.mock('../lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));

const sessionSecret = 's'.repeat(40);
const customer = { id: 'customer-1', telegram_id: '42' };
const order = {
  id: '3c172167-10a2-4d1a-ad1f-39bd75764018',
  order_number: 'ORD-123456',
  user_id: customer.id,
  user_phone: 'synthetic-phone',
  status: 'pending',
  total: 120000,
  items: [{ productName: 'Towel', quantity: 1, price: 120000 }],
  delivery_info: { address: 'synthetic-address' },
  refund: null,
};
const proof = newStatusToken();
const storedOrder = { ...order, status_token_hash: proof.hash, checkout_attempt_key_hash: 'attempt', checkout_request_hash: 'request' };
const ownCookie = () => SESSION_COOKIE + '=' + signSession({ uid: customer.id, tid: customer.telegram_id }, sessionSecret);
const request = (path, headers) => new Request('http://localhost' + path, { headers });

beforeEach(() => {
  vi.stubEnv('CUSTOMER_SESSION_SECRET', sessionSecret);
  db.getUser.mockReset();
  db.from.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

describe('customer order reads', () => {
  beforeEach(() => {
    const orders = [storedOrder, { ...storedOrder, id: 'order-2', order_number: 'ORD-999999', user_id: 'customer-2' }];
    db.from.mockImplementation(table => {
      const rows = table === 'users' ? [customer] : orders;
      const filters = [];
      const matching = () => rows.filter(row => filters.every(([field, value]) => row[field] === value));
      const query = {
        select: () => query,
        limit: () => query,
        eq: (field, value) => { filters.push([field, value]); return query; },
        order: async () => ({ data: matching() }),
        maybeSingle: async () => ({ data: matching()[0] || null }),
      };
      return query;
    });
  });

  test('both owner endpoints return the same complete order without the hash', async () => {
    const headers = { cookie: ownCookie(), 'x-ailem-customer': customer.id };
    const [list, status] = await Promise.all([
      listOrders(request('/api/me/orders', headers)),
      orderStatus(request('/api/orders/status?ref=' + order.id, headers)),
    ]);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ orders: [order] });
    expect(status.status).toBe(200);
    expect(status.headers.get('cache-control')).toBe('no-store');
    expect(await status.json()).toEqual({ order, access: 'owner' });
  });

  test('the list still requires a valid customer session', async () => {
    const response = await listOrders(request('/api/me/orders'));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'SESSION_REQUIRED' });
    expect(db.from).not.toHaveBeenCalled();
  });

  test('a status link only returns the existing public projection and cannot expose the hash', async () => {
    const guest = await orderStatus(request('/api/orders/status?ref=' + order.order_number));
    expect(await guest.json()).toEqual({ order: { order_number: order.order_number, status: 'pending' }, access: 'public' });
    const token = await orderStatus(request('/api/orders/status?ref=' + order.order_number, { 'x-order-token': proof.token }));
    expect(token.status).toBe(200);
    const reply = await token.json();
    expect(reply).toMatchObject({ access: 'token', order: { total: 120000 } });
    for (const field of ['status_token_hash', 'user_id', 'user_phone', 'delivery_info']) {
      expect(reply.order).not.toHaveProperty(field);
    }
  });
});

describe('admin route compatibility', () => {
  test('support sessions still returns the same denial with 401 for no token', async () => {
    const response = await supportSessions(request('/api/support/sessions'));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Forbidden' });
    expect(db.getUser).not.toHaveBeenCalled();
  });

  test.each([[403, null], [500, { message: 'database error' }]])('preserves denial status %i and the old body', async (status, error) => {
    db.getUser.mockResolvedValue({ data: { user: { id: 'supabase-user' } } });
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error }) };
    db.from.mockReturnValue(query);
    const response = await supportSessions(request('/api/support/sessions', { Authorization: 'Bearer synthetic' }));
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: 'Forbidden' });
    expect(db.from).toHaveBeenCalledExactlyOnceWith('admin_users');
  });
});
