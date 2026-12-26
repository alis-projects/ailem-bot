// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GET as readMe, PATCH as patchMe } from '../../app/api/me/route';
import { POST as cancelOrder } from '../../app/api/orders/cancel/route';
import { SESSION_COOKIE, signSession } from '../lib/customerSession';
import { newStatusToken } from '../lib/orderStatusToken';
import { cartVersion } from '../lib/selfService';

const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), updates: [] }));
vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({ from: db.from, rpc: db.rpc }),
}));
vi.mock('../lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));

const secret = 's'.repeat(40);
const proof = newStatusToken();
let customer, orders;
const cookie = (id = 'customer-1') => ({ cookie: `${SESSION_COOKIE}=${signSession({ uid: id, tid: '42' }, secret)}` });
const send = (handler, path, method, body, headers = cookie()) => handler(new Request(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body)
}));

beforeEach(() => {
  vi.stubEnv('CUSTOMER_SESSION_SECRET', secret);
  customer = { id: 'customer-1', telegram_id: '42', referral_code: null, cart: [{ id: 'A', quantity: 1 }] };
  orders = [{ id: 'order-1', order_number: 'ORD-123456', user_id: 'customer-1', status_token_hash: proof.hash }];
  db.updates.length = 0;
  db.rpc.mockReset();
  db.from.mockImplementation(table => {
    const filters = [];
    const query = {
      select: () => query,
      update: (fields) => { db.updates.push(fields); return { eq: async () => ({ error: null }) }; },
      eq: (field, value) => { filters.push([field, value]); return query; },
      maybeSingle: async () => ({
        data: (table === 'users' ? [customer] : orders).find(row => filters.every(([f, v]) => row[f] === v)) ?? null
      }),
    };
    return query;
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('account cart conflicts', () => {
  const next = [{ id: 'A', quantity: 2 }];

  test('the profile names the version of its cart', async () => {
    const { user } = await (await send(readMe, '/api/me', 'GET')).json();
    expect(user.cart_version).toBe(cartVersion('customer-1', customer.cart));
    expect(cartVersion('customer-1', null)).toBe(cartVersion('customer-1', []));
    expect(cartVersion('customer-1', [])).not.toBe(cartVersion('customer-2', []));
  });

  test('a save based on the current cart passes the exact stored cart to the database', async () => {
    db.rpc.mockResolvedValue({ data: true, error: null });
    const res = await send(patchMe, '/api/me', 'PATCH', { cart: next, expectedCartVersion: cartVersion('customer-1', customer.cart) });
    expect(res.status).toBe(200);
    expect(db.rpc).toHaveBeenCalledWith('update_customer_cart', { p_user_id: 'customer-1', p_expected: customer.cart, p_cart: next });
    expect(db.updates).toEqual([]);   // never a second, unconditional write
  });

  test('a save based on an old cart is refused and changes nothing else', async () => {
    db.rpc.mockResolvedValue({ data: false, error: null });
    const res = await send(patchMe, '/api/me', 'PATCH', { cart: next, phone: '+998900000000', expectedCartVersion: cartVersion('customer-1', []) }, { ...cookie(), 'x-ailem-customer': 'customer-1' });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('CART_CONFLICT');
    expect(db.rpc.mock.calls[0][1].p_expected).toBeNull();
    expect(db.updates).toEqual([]);
  });

  // The browser has one session: after another customer signs in, a tab still
  // showing the previous customer saves with the new customer's cookie.
  test('a save without a version is refused: it does not say whose cart it is', async () => {
    const res = await send(patchMe, '/api/me', 'PATCH', { cart: next, phone: '+998900000000' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('CART_VERSION_REQUIRED');
    expect(db.updates).toEqual([]);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  test.each([undefined, 'save:1'])("another customer's version is refused, even when both carts are the same (operation %s)", async (cartOperationId) => {
    customer.cart = [];
    db.rpc.mockImplementation(async (name, { p_expected }) => ({   // as the database functions do
      data: name === 'update_customer_cart' ? p_expected !== null : p_expected === null ? 'conflict' : 'applied', error: null
    }));
    const res = await send(patchMe, '/api/me', 'PATCH', { cart: next, expectedCartVersion: cartVersion('customer-2', []), cartOperationId });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('CART_CONFLICT');
    expect(db.rpc.mock.calls[0][1].p_expected).toBeNull();
    expect(db.updates).toEqual([]);
  });

  test.each([
    ['applied', 200, true],
    ['already_applied', 200, false],
    ['conflict', 409, undefined],
  ])('a one-time operation: %s -> %i', async (result, status, applied) => {
    db.rpc.mockResolvedValue({ data: result, error: null });
    const res = await send(patchMe, '/api/me', 'PATCH', {
      cart: next, expectedCartVersion: cartVersion('customer-1', customer.cart), cartOperationId: 'paid:ORD-1-2'
    });
    expect(res.status).toBe(status);
    expect((await res.json()).cartOperationApplied).toBe(applied);
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('apply_customer_cart_operation', {
      p_user_id: 'customer-1', p_operation_id: 'paid:ORD-1-2', p_expected: customer.cart, p_cart: next
    });
    expect(db.updates).toEqual([]);
  });

  test.each([
    { cart: next, cartOperationId: 'merge:1' },
    { cart: next, expectedCartVersion: cartVersion('customer-1', []), cartOperationId: '' },
    { cart: next, expectedCartVersion: cartVersion('customer-1', []), cartOperationId: 'a b' },
    { expectedCartVersion: cartVersion('customer-1', []) },
    { cart: next, expectedCartVersion: 'x' },
    { cart: next, expectedCartVersion: null },
  ])('a malformed version or operation is refused: %j', async (body) => {
    expect((await send(patchMe, '/api/me', 'PATCH', body)).status).toBe(400);
    expect(db.updates).toEqual([]);
  });
});

describe('cancelling an unpaid order', () => {
  const cancel = (headers, ref = 'ORD-123456') => send(cancelOrder, '/api/orders/cancel', 'POST', { ref }, headers);

  test.each([
    ['cancelled', 200, { status: 'rejected' }],
    ['already_closed', 200, { status: 'rejected' }],
    ['payment_in_progress', 409, { error: 'PAYMENT_IN_PROGRESS', status: 'pending' }],
    ['not_cancellable', 409, { error: 'ORDER_NOT_CANCELLABLE', status: 'approved' }],
  ])('%s -> %i', async (result, status, body) => {
    db.rpc.mockResolvedValue({ data: { result, status: body.status }, error: null });
    const res = await cancel(cookie());
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual(body);
    expect(db.rpc).toHaveBeenCalledWith('cancel_unpaid_customer_order', { p_order_id: 'order-1' });
  });

  test('a guest needs the token from checkout', async () => {
    db.rpc.mockResolvedValue({ data: { result: 'cancelled', status: 'rejected' }, error: null });
    expect((await cancel({ 'x-order-token': proof.token })).status).toBe(200);
    db.rpc.mockClear();
    expect((await cancel({})).status).toBe(404);
    expect((await cancel({ 'x-order-token': newStatusToken().token })).status).toBe(404);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  test("another customer's order and unknown references look the same", async () => {
    orders[0].user_id = 'customer-2';
    expect((await cancel(cookie())).status).toBe(404);
    expect((await cancel(cookie(), 'ORD-000000')).status).toBe(404);
    expect((await cancel(cookie(), '../x')).status).toBe(404);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  test('a database failure is not reported as cancelled', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: 'XX000' } });
    expect((await cancel(cookie())).status).toBe(500);
  });
});
