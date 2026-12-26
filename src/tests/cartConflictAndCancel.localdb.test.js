// @vitest-environment node
// Account cart conflicts and cancelling an unpaid order, against a RUNNING
// local app and the local Supabase stack with add-customer-cart-and-cancel.sql
// and add-customer-cart-operations.sql applied. Skipped without the LOCAL_* variables; refuses non-local URLs.
//   LOCAL_APP_URL, LOCAL_DB_URL, LOCAL_DB_SERVICE_ROLE_KEY, LOCAL_DB_ANON_KEY,
//   LOCAL_PAYME_KEY, LOCAL_BOT_TOKEN
// Run it with --no-file-parallelism next to ordersCheckout.localdb.test.js:
// creating any order expires the unpaid ones that suite has backdated.
import crypto from 'crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { pageOf } from './helpers/customerPage';

const env = {
  app: process.env.LOCAL_APP_URL, url: process.env.LOCAL_DB_URL, anon: process.env.LOCAL_DB_ANON_KEY,
  service: process.env.LOCAL_DB_SERVICE_ROLE_KEY, payme: process.env.LOCAL_PAYME_KEY, bot: process.env.LOCAL_BOT_TOKEN
};
const enabled = Object.values(env).every(Boolean);
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
if (enabled && (!LOCAL.test(env.app) || !LOCAL.test(env.url))) throw new Error('refusing non-local URLs');

describe.skipIf(!enabled)('cart conflicts and order cancellation (local)', () => {
  const tag = `cc-${Date.now()}`;
  const tg = String(9_700_000_000 + Math.floor(Math.random() * 1e6));
  let service, anon, cookie, userId, productId;
  const orders = [];
  let n = 0;
  const call = async (path, { method = 'GET', body, headers = { cookie } } = {}) => {
    n += 1;
    const res = await fetch(`${env.app}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.88.${Math.floor(n / 250)}.${n % 250}`, ...headers },
      body: body && JSON.stringify(body)
    });
    return { status: res.status, json: await res.json(), setCookie: res.headers.get('set-cookie') };
  };
  const payme = (method, params) => call('/api/payme-webhook', {
    method: 'POST', body: { id: 1, method, params },
    headers: { Authorization: `Basic ${Buffer.from(`Paycom:${env.payme}`).toString('base64')}` }
  }).then(r => r.json);
  const state = async (order) => {
    const [{ data: o }, { data: u }, { data: p }] = await Promise.all([
      service.from('orders').select('status, stock_reservation, bonus_reservation, payme_state').eq('order_number', order.orderNumber).single(),
      service.from('users').select('bonus_points').eq('id', userId).single(),
      service.from('products').select('stock').eq('id', productId).single()
    ]);
    return { ...o, bonus: u.bonus_points, stock: p.stock };
  };
  const place = async (account = 'user') => {
    const headers = account === 'user' ? pageOf(cookie) : {};
    const body = {
      account, items: [{ productId, quantity: 1 }], useBonusPoints: account === 'user',
      delivery: { courier: "O'zi olib ketish", fullName: 'Sinov', phone: '+998900000000' }
    };
    const { json: { quote } } = await call('/api/orders', { method: 'POST', headers, body: { ...body, mode: 'quote' } });
    const { status, json } = await call('/api/orders', { method: 'POST', headers, body: { ...body, mode: 'create', expectedTotal: quote.total } });
    expect(status).toBe(201);
    orders.push(json.order.orderNumber);
    return json.order;
  };
  const cancel = (order, headers = { cookie }) => call('/api/orders/cancel', { method: 'POST', headers, body: { ref: order.orderNumber } });
  const startPayment = (order, id) => payme('CreateTransaction', {
    id, time: Date.now(), amount: Math.round(order.total * 100), account: { order_id: order.paymeOrderId }
  });

  beforeAll(async () => {
    service = createClient(env.url, env.service, { auth: { persistSession: false } });
    anon = createClient(env.url, env.anon, { auth: { persistSession: false } });
    const data = { auth_date: Math.floor(Date.now() / 1000), first_name: 'Sinov', id: tg };
    const check = Object.entries(data).map(([k, v]) => `${k}=${v}`).sort().join('\n');
    const key = crypto.createHash('sha256').update(env.bot).digest();
    const login = await call('/api/auth/telegram-login', {
      method: 'POST', headers: {}, body: { ...data, hash: crypto.createHmac('sha256', key).update(check).digest('hex') }
    });
    expect(login.status).toBe(200);
    cookie = login.setCookie.split(';')[0];
    userId = (await service.from('users').select('id').eq('telegram_id', tg).single()).data.id;
    const { data: cat } = await service.from('categories').select('name').limit(1).single();
    const { data: product, error } = await service.from('products').insert({
      name: tag, price: 100000, image: `${env.url}/storage/v1/object/public/product-images/products/shared.svg`,
      category_name: cat.name, stock: 10, visible: true, variants: []
    }).select('id').single();
    if (error) throw error;
    productId = product.id;
  });
  beforeEach(async () => {
    await service.from('users').update({ bonus_points: 5000, cart: [] }).eq('id', userId);
    await service.from('products').update({ stock: 10 }).eq('id', productId);
  });
  afterAll(async () => {
    if (!service) return;
    if (orders.length) await service.from('orders').delete().in('order_number', orders);
    if (productId) await service.from('products').delete().eq('id', productId);
    if (userId) {
      await service.from('bonus_history').delete().eq('user_id', userId);
      await service.from('users').delete().eq('id', userId);
    }
  });

  test('a one-time cart change is applied once, whatever happened since', async () => {
    const A = { id: 'A', quantity: 1 }, G = { id: 'G', quantity: 1 }, APP = { id: 'APP', quantity: 1 };
    const id = `merge:${crypto.randomUUID()}`;
    const save = (cart, version, operation) => call('/api/me', {
      method: 'PATCH', body: { cart, expectedCartVersion: version, ...(operation && { cartOperationId: operation }) }
    });
    const start = (await call('/api/me')).json.user.cart_version;
    // the same request twice at once (a retry while the first is still running)
    const twice = await Promise.all([save([A, G], start, id), save([A, G], start, id)]);
    expect(twice.map(r => r.status)).toEqual([200, 200]);
    expect(twice.map(r => r.json.cartOperationApplied).sort()).toEqual([false, true]);
    // G is deleted and APP added in the app; the browser that lost its answer repeats the merge
    const merged = (await call('/api/me')).json.user.cart_version;
    expect((await save([A, APP], merged)).status).toBe(200);
    const repeated = await save([A, G], start, id);
    expect(repeated).toMatchObject({ status: 200, json: { cartOperationApplied: false } });
    expect(repeated.json.user.cart).toEqual([A, APP]);
    // a new operation on an old version is refused and stays possible
    const other = `paid:${tag}`;
    expect((await save([], start, other)).status).toBe(409);
    expect((await save([APP], repeated.json.user.cart_version, other)).json).toMatchObject({ cartOperationApplied: true, user: { cart: [APP] } });
  });

  test('ids of ordinary saves are removed after 30 days, the others stay', async () => {
    const old = new Date(Date.now() - 31 * 86_400_000).toISOString();
    const ids = [`save:old-${tag}`, `save:new-${tag}`, `merge:old-${tag}`];
    const { error } = await service.from('customer_cart_operations').insert([
      { user_id: userId, operation_id: ids[0], created_at: old },
      { user_id: userId, operation_id: ids[1], created_at: new Date().toISOString() },
      { user_id: userId, operation_id: ids[2], created_at: old }
    ]);
    expect(error).toBeNull();
    const version = (await call('/api/me')).json.user.cart_version;
    const saved = await call('/api/me', { method: 'PATCH', body: { cart: [], expectedCartVersion: version, cartOperationId: `save:now-${tag}` } });
    expect(saved.json.cartOperationApplied).toBe(true);
    const { data } = await service.from('customer_cart_operations').select('operation_id').eq('user_id', userId).in('operation_id', ids);
    expect(data.map(o => o.operation_id).sort()).toEqual([ids[1], ids[2]].sort());
  });

  test('browsers cannot reach the one-time cart changes directly', async () => {
    expect((await anon.from('customer_cart_operations').select('*')).error).toBeTruthy();
    expect((await anon.rpc('apply_customer_cart_operation', { p_user_id: userId, p_operation_id: 'x', p_expected: [], p_cart: [] })).error).toBeTruthy();
  });

  test('an old copy of the cart cannot overwrite a newer one', async () => {
    const A = { id: 'A', quantity: 1, cartItemId: 1734000000000.1234 }, B = { id: 'B', quantity: 1 }, SITE = { id: 'SITE', quantity: 2 };
    const seen = (await call('/api/me')).json.user.cart_version;
    const first = await call('/api/me', { method: 'PATCH', body: { cart: [A], expectedCartVersion: seen } });
    expect(first.status).toBe(200);
    // the website adds a line; the app still holds the version before it
    expect((await call('/api/me', { method: 'PATCH', body: { cart: [A, SITE], expectedCartVersion: first.json.user.cart_version } })).status).toBe(200);
    const stale = { cart: [A, B], expectedCartVersion: first.json.user.cart_version };
    expect(await call('/api/me', { method: 'PATCH', body: stale })).toMatchObject({ status: 409, json: { error: 'CART_CONFLICT' } });
    const now = (await call('/api/me')).json.user;
    expect(now.cart).toEqual([A, SITE]);
    // merged on the current version it is saved; repeating a lost response is not a conflict
    const merged = { cart: [A, SITE, B], expectedCartVersion: now.cart_version };
    for (let i = 0; i < 2; i++) expect((await call('/api/me', { method: 'PATCH', body: merged })).status).toBe(200);
    expect((await call('/api/me')).json.user.cart).toEqual([A, SITE, B]);
  });

  test('of parallel saves from one version exactly one wins', async () => {
    const seen = (await call('/api/me')).json.user.cart_version;
    const results = await Promise.all([1, 2, 3, 4, 5].map(q =>
      call('/api/me', { method: 'PATCH', body: { cart: [{ id: 'A', quantity: q }], expectedCartVersion: seen } })));
    expect(results.map(r => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
  });

  test('cancelling returns the bonus once and closes the order for Payme', async () => {
    const order = await place();
    expect(await state(order)).toMatchObject({ status: 'pending', bonus: 0, bonus_reservation: 'held', stock: 10 });
    const results = await Promise.all([cancel(order), cancel(order), cancel(order)]);
    expect(results.map(r => r.status)).toEqual([200, 200, 200]);
    expect(await state(order)).toMatchObject({ status: 'rejected', bonus: 5000, bonus_reservation: 'released', stock: 10 });
    expect((await startPayment(order, `${tag}-late`)).error.code).toBe(-31051);
    expect((await state(order)).stock).toBe(10);
  });

  test('an order Payme has started on is not cancelled, until Payme cancels it', async () => {
    const order = await place();
    expect((await startPayment(order, `${tag}-open`)).result.state).toBe(1);
    expect(await cancel(order)).toMatchObject({ status: 409, json: { error: 'PAYMENT_IN_PROGRESS', status: 'pending' } });
    expect(await state(order)).toMatchObject({ status: 'pending', stock: 9, stock_reservation: 'held', bonus: 0 });
    await payme('CancelTransaction', { id: `${tag}-open`, reason: 3 });
    expect((await cancel(order)).status).toBe(200);
    expect(await state(order)).toMatchObject({ status: 'rejected', stock: 10, bonus: 5000 });
  });

  test('a paid order is never cancelled', async () => {
    const order = await place();
    await startPayment(order, `${tag}-paid`);
    expect((await payme('PerformTransaction', { id: `${tag}-paid` })).result.state).toBe(2);
    expect(await cancel(order)).toMatchObject({ status: 409, json: { error: 'ORDER_NOT_CANCELLABLE', status: 'approved' } });
    expect((await state(order)).status).toBe('approved');
  });

  test('payment and cancel at the same moment: exactly one wins', async () => {
    const wins = { cancel: 0, payment: 0 };
    for (let i = 0; i < 12; i++) {
      await service.from('users').update({ bonus_points: 5000 }).eq('id', userId);
      await service.from('products').update({ stock: 10 }).eq('id', productId);
      const order = await place();
      // the payment starts 0–33 ms later, so that both orders of arrival occur
      const [pay, stop] = await Promise.all([
        new Promise(done => setTimeout(done, i * 3)).then(() => startPayment(order, `${tag}-race-${i}`)),
        cancel(order)
      ]);
      const after = await state(order);
      if (stop.status === 200) {
        wins.cancel++;
        expect(pay.error?.code).toBe(-31051);
        expect(after).toMatchObject({ status: 'rejected', stock: 10, bonus: 5000 });
      } else {
        wins.payment++;
        expect(stop.json.error).toBe('PAYMENT_IN_PROGRESS');
        expect(pay.result.state).toBe(1);
        expect(after).toMatchObject({ status: 'pending', stock: 9, bonus: 0 });
      }
    }
    expect(wins.cancel).toBeGreaterThan(0);
    console.log('race wins', wins);
  }, 60_000);

  test('a guest cancels with the checkout token only; browsers cannot call the functions', async () => {
    const order = await place('guest');
    expect((await cancel(order, {})).status).toBe(404);
    expect((await cancel(order)).status).toBe(404);   // signed in as someone else
    expect((await cancel(order, { 'x-order-token': order.statusToken })).status).toBe(200);
    for (const [fn, args] of [
      ['cancel_unpaid_customer_order', { p_order_id: 'x' }],
      ['update_customer_cart', { p_user_id: userId, p_expected: [], p_cart: [] }]
    ]) expect((await anon.rpc(fn, args)).error?.code).toBe('42501');
  });
});
