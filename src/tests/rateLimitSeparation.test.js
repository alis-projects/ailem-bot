// @vitest-environment node
// Every route has its own request counter: a busy one never blocks another.
// Real routes and the real limiter.
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GET as profile, PATCH as saveProfile } from '../../app/api/me/route';
import { GET as myOrders } from '../../app/api/me/orders/route';
import { POST as telegramLogin } from '../../app/api/auth/telegram-app-login/route';
import { POST as support } from '../../app/api/support/message/route';
import { POST as payme } from '../../app/api/payme-webhook/route';
import { POST as click } from '../../app/api/click-webhook/route';
import { rateLimit } from '../lib/rate-limit';
import { ANNA, BOB, bearerOf, cookieOf, database, resetWorld, world } from './helpers/twoCustomers';

const m = vi.hoisted(() => ({ connect: vi.fn(), rpc: vi.fn() }));
vi.mock('next/server', async original => ({ ...await original(), after: vi.fn() }));
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: m.connect }));

const PAYME_KEY = 'synthetic-live-key', CLICK_KEY = 'synthetic-click-key';
const basic = (key) => ({ authorization: `Basic ${Buffer.from(`Paycom:${key}`).toString('base64')}` });
let lastIp = 0;
const newIp = () => `10.30.0.${++lastIp}`;
const call = (route, method, ip, headers, body) => route(new Request('http://localhost/api', {
  method, headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip, ...headers },
  ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) })
}));
const asSite = (id) => ({ cookie: cookieOf(id), 'x-ailem-customer': id });
const asApp = (id) => ({ authorization: bearerOf(id), 'x-ailem-customer': id });

const paymeCall = (ip, method = 'PerformTransaction', key = PAYME_KEY) => call(payme, 'POST', ip, basic(key),
  { jsonrpc: '2.0', id: 1, method, params: { id: 'tx-1' } });
const clickCall = (ip, key = CLICK_KEY) => {
  const body = { method: 'complete', click_trans_id: 123, service_id: '5', merchant_trans_id: '12', merchant_prepare_id: 99, amount: '10', action: 1, sign_time: '2026-12-27 12:00:00' };
  const text = `${body.click_trans_id}${body.service_id}${key}${body.merchant_trans_id}${body.merchant_prepare_id}${body.amount}${body.action}${body.sign_time}`;
  return call(click, 'POST', ip, {}, { ...body, sign_string: createHash('md5').update(text).digest('hex') });
};
const statuses = async (times, send) => {
  const all = [];
  for (let i = 0; i < times; i++) all.push((await send(i)).status);
  return all;
};
const only = (status, times) => Array(times).fill(status);
// The limiter lives as long as the file, so the clock never goes back.
let clock = Date.now();
const nextMinute = () => vi.setSystemTime(clock += 61_000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  nextMinute();
  resetWorld();
  for (const [name, value] of Object.entries({
    PAYME_KEY, PAYME_TEST_KEY: '', PAYME_ADDITIONAL_KEYS: '', CLICK_SECRET_KEY: CLICK_KEY, CLICK_SERVICE_ID: '5',
    TELEGRAM_BOT_TOKEN: '', NEXT_PUBLIC_ADMIN_CHAT_ID: ''
  })) vi.stubEnv(name, value);
  m.rpc.mockReset().mockImplementation(async (name) => (/^(payme|click)_/.test(name)
    ? { data: { result: name.startsWith('payme') ? 'already_performed' : 'already_processed', perform_time: 2000, state: 2 }, error: null }
    : null));
  m.connect.mockReset().mockImplementation(() => {
    const db = database();
    return { ...db, rpc: async (name, args) => (await m.rpc(name, args)) ?? db.rpc(name, args) };
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const routes = {
  'profile reads': (ip) => call(profile, 'GET', ip, asSite(ANNA)),
  'profile saves': (ip) => call(saveProfile, 'PATCH', ip, asSite(ANNA), { phone: '+998 90 000 00 01' }),
  'order history': (ip) => call(myOrders, 'GET', ip, asSite(ANNA)),
  'Telegram sign-in': (ip) => call(telegramLogin, 'POST', ip),
  'support messages': (ip) => call(support, 'POST', ip),
  'refused Payme requests': (ip) => paymeCall(ip, 'PerformTransaction', 'wrong'),
  'refused Click requests': (ip) => clickCall(ip, 'wrong')
};
const limits = {
  'profile reads': 60, 'profile saves': 60, 'order history': 60, 'Telegram sign-in': 60,
  'support messages': 15, 'refused Payme requests': 30, 'refused Click requests': 20
};

test.each(Object.keys(routes))('%s have a limit that blocks nothing else', async (busy) => {
  const ip = newIp();
  const seen = await statuses(limits[busy] + 1, () => routes[busy](ip));
  expect(seen.slice(0, -1)).not.toContain(429);
  expect(seen.at(-1)).toBe(429);
  for (const [name, send] of Object.entries(routes)) {
    if (name !== busy) expect([name, (await send(ip)).status]).not.toContain(429);
  }
  expect((await paymeCall(ip)).status).toBe(200);
  expect((await clickCall(ip)).status).toBe(200);
  nextMinute();
  expect((await routes[busy](ip)).status).not.toBe(429);
});

test.each([['site', asSite], ['app', asApp]])('a customer on the %s is counted by account, not by address', async (_name, as) => {
  const ip = newIp();
  const people = Array.from({ length: 20 }, (_, i) => `44444444-4444-4444-8444-4444444444${10 + i}`);
  world.tables.users.push(...people.map((id, i) => ({ id, telegram_id: `${200 + i}`, name: 'C', phone: '+998900000000' })));
  for (const id of people) {
    expect(await statuses(5, () => call(profile, 'GET', ip, as(id)))).toEqual(only(200, 5));
    expect(await statuses(5, () => call(saveProfile, 'PATCH', ip, as(id), { phone: '+998 90 000 00 01' }))).toEqual(only(200, 5));
    expect(await statuses(5, () => call(myOrders, 'GET', ip, as(id)))).toEqual(only(200, 5));
  }
  expect(await statuses(61, () => call(profile, 'GET', newIp(), as(ANNA)))).toEqual([...only(200, 60), 429]);
  expect((await call(profile, 'GET', newIp(), as(BOB))).status).toBe(200);
});

test.each([['profile', profile, 'GET'], ['profile save', saveProfile, 'PATCH'], ['order history', myOrders, 'GET']])('%s: one address has a ceiling before the database is asked', async (_name, route, method) => {
  const ip = newIp();
  expect(await statuses(600, () => call(route, method, ip, {}, { phone: '+998 90 000 00 01' }))).toEqual(only(401, 600));
  m.connect.mockClear();
  expect((await call(route, method, ip, asSite(ANNA), { phone: '+998 90 000 00 01' })).status).toBe(429);
  expect(m.connect).not.toHaveBeenCalled();
});

describe.each([
  ['Payme', paymeCall, { error: { code: -32600 } }],
  ['Click', clickCall, { error: -9 }]
])('%s notifications', (_name, notify, refusal) => {
  const stored = () => m.rpc.mock.calls.filter(([name]) => /^(payme|click)_/.test(name)).length;

  test('from one address: a busy minute with repeats is accepted', async () => {
    const ip = newIp();
    expect(await statuses(200, () => notify(ip))).toEqual(only(200, 200));
    expect(stored()).toBe(200);
  });

  test('wrong keys have a low limit of their own, which does not block the real ones', async () => {
    const ip = newIp();
    const wrong = () => (notify === paymeCall ? notify(ip, 'PerformTransaction', 'wrong') : notify(ip, 'wrong'));
    expect((await statuses(100, wrong)).filter(s => s === 429).length).toBeGreaterThanOrEqual(70);
    expect(stored()).toBe(0);
    expect((await notify(ip)).status).toBe(200);
  });

  test('wrong keys do use up the ceiling of all requests from the address', async () => {
    const ip = newIp();
    await statuses(100, () => (notify === paymeCall ? notify(ip, 'PerformTransaction', 'wrong') : notify(ip, 'wrong')));
    expect(await statuses(501, () => notify(ip))).toEqual([...only(200, 500), 429]);
    expect((await (notify === paymeCall ? clickCall : paymeCall)(ip)).status).toBe(200);
    nextMinute();
    expect((await notify(ip)).status).toBe(200);
  });

  test('above the ceiling nothing is stored, and a repeat a minute later is accepted', async () => {
    const ip = newIp();
    await statuses(600, () => notify(ip));
    const before = stored();
    const refused = await notify(ip);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject(refusal);
    expect(stored()).toBe(before);
    nextMinute();
    expect((await notify(ip)).status).toBe(200);
    expect(stored()).toBe(before + 1);
  });
});

test('a route cannot share a counter by leaving out its name', () => {
  expect(() => rateLimit(new Request('http://localhost/'), { maxRequests: 1 })).toThrow(/bucket/);
});
