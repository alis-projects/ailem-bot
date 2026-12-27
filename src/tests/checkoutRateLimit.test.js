// @vitest-environment node
// Request limits of the checkout, with the real routes and the real limiter.
// Customers of one mobile operator can share an address, so a signed-in
// customer is counted by account and only a guest by address.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { POST as orders } from '../../app/api/orders/route';
import { POST as cartQuote } from '../../app/api/cart/quote/route';
import { GET as profile, PATCH as saveProfile } from '../../app/api/me/route';
import { ANNA, BOB, PRODUCT, bearerOf, cookieOf, database, placedOrders, resetWorld, world } from './helpers/twoCustomers';

const m = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: m.connect }));

let lastIp = 0;
const newIp = () => `10.20.0.${++lastIp}`;
const asSite = (id) => ({ cookie: cookieOf(id), 'x-ailem-customer': id });
const asApp = (id) => ({ authorization: bearerOf(id) });
const call = (route, method, ip, who, body, headers) => route(new Request('http://localhost/api', {
  method, headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip, ...who, ...headers },
  ...(body && { body: JSON.stringify(body) })
}));
const goods = {
  items: [{ productId: PRODUCT, quantity: 1 }],
  delivery: { courier: "O'zi olib ketish", fullName: 'Buyer', phone: '+998 90 000 00 01' }
};
const accountOf = (who) => (who ? 'user' : 'guest');
const create = (ip, who, key, account = accountOf(who)) => call(orders, 'POST', ip, who,
  { ...goods, account, mode: 'create', expectedTotal: 100000 }, key && { 'Idempotency-Key': key });
const orderQuote = (ip, who) => call(orders, 'POST', ip, who, { ...goods, account: accountOf(who), mode: 'quote' });
const quote = (ip, who) => call(cartQuote, 'POST', ip, who, { ...goods, account: accountOf(who) });
const statuses = async (times, send) => {
  const all = [];
  for (let i = 0; i < times; i++) all.push((await send(i)).status);
  return all;
};
const only = (status, times) => Array(times).fill(status);
// The limiter lives as long as the file, so the clock never goes back.
let clock = Date.now();
const nextMinute = () => vi.setSystemTime(clock += 61_000);
const KEY = '00000000-0000-4000-8000-0000000000aa';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  nextMinute();
  resetWorld();
  m.connect.mockReset().mockImplementation(database);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([['site', asSite], ['app', asApp]])('a signed-in customer on the %s', (_name, as) => {
  test('can order after reading the profile and changing the cart', async () => {
    const ip = newIp();
    let version = (await (await call(profile, 'GET', ip, as(ANNA))).json()).user.cart_version;
    for (let i = 1; i <= 25; i++) {
      const saved = await call(saveProfile, 'PATCH', ip, as(ANNA), { cart: [{ id: PRODUCT, quantity: i }], expectedCartVersion: version });
      expect(saved.status).toBe(200);
      const read = await call(profile, 'GET', ip, as(ANNA));
      expect(read.status).toBe(200);
      version = (await read.json()).user.cart_version;
    }
    expect((await create(ip, as(ANNA))).status).toBe(201);
  });

  test('can order after many price calculations, and the other way round', async () => {
    const ip = newIp();
    expect(await statuses(60, () => orderQuote(ip, as(ANNA)))).toEqual(only(200, 60));
    expect(await statuses(120, () => quote(ip, as(ANNA)))).toEqual(only(200, 120));
    expect(await statuses(30, () => create(ip, as(ANNA)))).toEqual(only(201, 30));
    expect((await create(ip, as(ANNA))).status).toBe(429);
    nextMinute();
    await statuses(31, () => create(ip, as(ANNA)));
    expect((await orderQuote(ip, as(ANNA))).status).toBe(200);
    expect((await quote(ip, as(ANNA))).status).toBe(200);
  });

  test('is limited by account, whatever the address', async () => {
    const ip = newIp();
    expect(await statuses(31, () => create(newIp(), as(ANNA)))).toEqual([...only(201, 30), 429]);
    // the site and the app share the account's limit
    expect((await create(ip, asSite(ANNA))).status).toBe(429);
    expect((await create(ip, asApp(ANNA))).status).toBe(429);
    expect((await create(ip, as(BOB))).status).toBe(201);
    expect((await create(ip)).status).toBe(201);
    expect(await statuses(61, () => orderQuote(newIp(), as(ANNA)))).toEqual([...only(200, 60), 429]);
    expect(await statuses(121, () => quote(newIp(), as(ANNA)))).toEqual([...only(200, 120), 429]);
    nextMinute();
    expect((await create(ip, as(ANNA))).status).toBe(201);
  });
});

test('twenty customers behind one address can all calculate and order', async () => {
  const ip = newIp();
  const customers = Array.from({ length: 20 }, (_, i) => `33333333-3333-4333-8333-3333333333${10 + i}`);
  world.tables.users.push(...customers.map((id, i) => ({ id, telegram_id: `${100 + i}`, name: 'C', phone: '+998900000000', bonus_points: 0 })));
  for (const id of customers) {
    expect(await statuses(10, () => quote(ip, asSite(id)))).toEqual(only(200, 10));
    expect(await statuses(3, () => orderQuote(ip, asSite(id)))).toEqual(only(200, 3));
    expect(await statuses(2, () => create(ip, asApp(id)))).toEqual([201, 201]);
  }
  expect(placedOrders()).toHaveLength(40);
});

describe('a guest', () => {
  test('is limited by address and does not limit customers there', async () => {
    const ip = newIp();
    expect(await statuses(31, () => create(ip))).toEqual([...only(201, 30), 429]);
    expect(await statuses(61, () => orderQuote(ip))).toEqual([...only(200, 60), 429]);
    expect(await statuses(121, () => quote(ip))).toEqual([...only(200, 120), 429]);
    expect((await create(newIp())).status).toBe(201);
    expect((await create(ip, asSite(ANNA))).status).toBe(201);
    expect((await quote(ip, asApp(ANNA))).status).toBe(200);
  });

  test('cannot get a limit of its own by naming an account', async () => {
    const ip = newIp();
    const claims = (i) => ({ cookie: 'ailem_session=forged', 'x-ailem-customer': `someone-${i}` });
    expect(await statuses(31, (i) => create(ip, claims(i)))).toEqual([...only(401, 30), 429]);
    expect((await create(ip)).status).toBe(429);
    // the account named was not limited
    expect(await statuses(30, () => create(ip, { cookie: cookieOf(ANNA), 'x-ailem-customer': BOB }))).toEqual(only(409, 30));
    expect((await create(ip, asSite(BOB))).status).toBe(201);
  });
});

test.each([['orders', orders, 600], ['cart quote', cartQuote, 1200]])('%s: one address has a ceiling before any work is done', async (_name, route, ceiling) => {
  const ip = newIp();
  const send = (address) => route(new Request('http://localhost/api', { method: 'POST', headers: { 'x-forwarded-for': address }, body: 'not json' }));
  expect(await statuses(ceiling, () => send(ip))).toEqual(only(400, ceiling));
  expect((await send(ip)).status).toBe(429);
  m.connect.mockClear();
  expect((await call(route, 'POST', ip, asSite(ANNA), { ...goods, account: 'user', mode: 'quote' })).status).toBe(429);
  expect(m.connect).not.toHaveBeenCalled();
  expect((await send(newIp())).status).toBe(400);
});

describe.each([['a customer', () => asSite(ANNA)], ['a guest', () => undefined]])('%s repeats an order after 429', (_name, who) => {
  test('the refused attempt is stored once when it is repeated', async () => {
    const ip = newIp();
    await statuses(30, () => create(ip, who()));
    const before = placedOrders().length;
    const refused = await create(ip, who(), KEY);
    expect(refused.status).toBe(429);
    expect((await refused.json()).error).toBe('RATE_LIMITED');
    expect(placedOrders()).toHaveLength(before);
    nextMinute();
    const first = await create(ip, who(), KEY), second = await create(ip, who(), KEY);
    expect([first.status, second.status]).toEqual([201, 200]);
    expect((await second.json()).order.orderNumber).toBe((await first.json()).order.orderNumber);
    expect(placedOrders()).toHaveLength(before + 1);
  });

  test('an order whose answer was lost is found again, not repeated', async () => {
    const ip = newIp();
    const { order } = await (await create(ip, who(), KEY)).json();
    await statuses(29, () => create(ip, who()));
    expect((await create(ip, who(), KEY)).status).toBe(429);
    nextMinute();
    const again = await create(ip, who(), KEY);
    expect(again.status).toBe(200);
    expect((await again.json()).order.orderNumber).toBe(order.orderNumber);
    expect(placedOrders()).toHaveLength(30);
  });
});
