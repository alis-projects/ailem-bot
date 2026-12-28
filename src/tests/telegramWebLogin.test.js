// @vitest-environment node
// Sign-in on the website through Telegram (OpenID Connect): the real routes,
// signatures and PKCE; Telegram and the database are replaced.
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GET as start } from '../../app/api/auth/telegram/start/route';
import { GET as callback } from '../../app/api/auth/telegram/callback/route';
import { POST as logout } from '../../app/api/auth/logout/route';
import { GET as profile } from '../../app/api/me/route';
import { GET as myOrders } from '../../app/api/me/orders/route';
import { SESSION_COOKIE } from '../lib/customerSession';
import { SIGNED_IN_COOKIE } from '../utils/signedInMarker';
import { fakeTelegram, strangersKey } from './helpers/fakeTelegram';
import { ANNA, BOB, cookieOf, database, resetWorld, world } from './helpers/twoCustomers';

const m = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: m.connect }));

const CLIENT_ID = '991010101', CLIENT_SECRET = 'synthetic-client-secret';
const ATTEMPT = '__Host-ailem_login';
const PRODUCT = '3f2b8c1e-9a4d-4f6b-8e21-5d7c9b0a1234';
let telegram, clock = Date.now(), lastIp = 0;

// One browser: keeps cookies like a real one does
function openBrowser(cookies = {}) {
  const jar = new Map(Object.entries(cookies));
  const ip = `10.40.${Math.floor(++lastIp / 250)}.${lastIp % 250}`;
  const browser = {
    jar,
    async open(route, url, { method = 'GET', headers = {} } = {}) {
      const target = new URL(url, 'https://www.ailem.uz');
      const response = await route(new Request(target.href.replace('https://', 'http://'), {
        method,
        headers: {
          host: target.host, 'x-forwarded-proto': 'https', 'x-forwarded-for': ip,
          cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers
        }
      }));
      for (const set of response.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(set);
        if (/max-age=0/i.test(set)) jar.delete(name); else jar.set(name, value);
      }
      return response;
    },
    start: (query = '') => browser.open(start, `/api/auth/telegram/start${query}`),
    async signIn(claims, { returnTo, ...options } = {}) {
      const asked = await browser.start(returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : '');
      return browser.open(callback, telegram.confirm(asked.headers.get('location'), claims, options));
    }
  };
  return browser;
}
const goesTo = (response) => [response.status, response.headers.get('location')];
const setCookie = (response, name) => response.headers.getSetCookie().find(c => c.startsWith(`${name}=`));
const anna = { id: 42, name: 'Anna Yangi', preferred_username: 'anna' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(clock += 61_000);
  resetWorld();
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://www.ailem.uz');
  vi.stubEnv('TELEGRAM_OIDC_CLIENT_ID', CLIENT_ID);
  vi.stubEnv('TELEGRAM_OIDC_CLIENT_SECRET', CLIENT_SECRET);
  telegram = fakeTelegram({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  vi.stubGlobal('fetch', telegram.fetch);
  m.connect.mockReset().mockImplementation(database);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('start', () => {
  test('sends the browser to Telegram with a state and a PKCE challenge', async () => {
    const browser = openBrowser();
    const response = await browser.start();
    expect(response.status).toBe(303);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const url = new URL(response.headers.get('location'));
    expect(url.origin + url.pathname).toBe('https://oauth.telegram.org/auth');
    const { state, code_challenge, ...asked } = Object.fromEntries(url.searchParams);
    expect(asked).toEqual({
      client_id: CLIENT_ID, response_type: 'code', code_challenge_method: 'S256',
      redirect_uri: 'https://www.ailem.uz/api/auth/telegram/callback',
      scope: 'openid profile telegram:bot_access'
    });
    expect(state).toMatch(/^[\w-]{43}$/);
    expect(code_challenge).toMatch(/^[\w-]{43}$/);
    expect(url.href).not.toContain(CLIENT_SECRET);
    const cookie = setCookie(response, ATTEMPT);
    for (const attribute of [/; Path=\/(;|$)/i, /HttpOnly/i, /Secure/i, /SameSite=lax/i, /Max-Age=600/i]) expect(cookie).toMatch(attribute);
    expect(cookie).not.toMatch(/Domain/i);
  });

  test('every attempt has its own state and verifier', async () => {
    const browser = openBrowser();
    const urls = [await browser.start(), await browser.start()].map(r => new URL(r.headers.get('location')).searchParams);
    expect(urls[0].get('state')).not.toBe(urls[1].get('state'));
    expect(urls[0].get('code_challenge')).not.toBe(urls[1].get('code_challenge'));
  });

  test.each(['TELEGRAM_OIDC_CLIENT_ID', 'TELEGRAM_OIDC_CLIENT_SECRET', 'CUSTOMER_SESSION_SECRET'])('without %s the login page says so', async (name) => {
    vi.stubEnv(name, '');
    const response = await openBrowser().start('?returnTo=orderHistory');
    expect(goesTo(response)).toEqual([303, '/login?error=unavailable&returnTo=orderHistory']);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  test.each(['ailem.uz', 'example.com'])('on %s it goes to the site address first: the cookie must be there', async (host) => {
    const response = await openBrowser().open(start, `https://${host}/api/auth/telegram/start?returnTo=referrals`);
    expect(goesTo(response)).toEqual([303, 'https://www.ailem.uz/api/auth/telegram/start?returnTo=referrals']);
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});

describe('a finished sign-in', () => {
  test('opens the account the customer already has, with everything in it', async () => {
    const cart = [{ id: 'A', quantity: 2 }];
    Object.assign(world.tables.users[0], { bonus_points: 15000, cart, favorites: ['p1'], referral_code: 'ANNA1', referred_by: 'BOB1', total_orders: 3, role: 'customer' });
    const before = structuredClone(world.tables.users);
    const browser = openBrowser();
    const response = await browser.signIn(anna);
    expect(goesTo(response)).toEqual([303, '/']);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(world.tables.users).toEqual([{ ...before[0], name: 'Anna Yangi', username: 'anna' }, before[1]].map(u => expect.objectContaining(u)));

    const { user } = await (await browser.open(profile, '/api/me')).json();
    expect(user).toMatchObject({ id: ANNA, bonus_points: 15000, cart, favorites: ['p1'], referral_code: 'ANNA1', referred_by: 'BOB1', total_orders: 3 });
    const orders = await (await browser.open(myOrders, '/api/me/orders', { headers: { 'x-ailem-customer': ANNA } })).json();
    expect(orders.orders.map(o => o.id)).toEqual([`received-${ANNA}`]);
  });

  test('sets the session, tells the page once and forgets the attempt', async () => {
    const browser = openBrowser();
    const response = await browser.signIn(anna);
    const session = setCookie(response, SESSION_COOKIE);
    for (const attribute of [/HttpOnly/i, /Secure/i, /SameSite=lax/i, /Max-Age=2592000/i]) expect(session).toMatch(attribute);
    expect(setCookie(response, SIGNED_IN_COOKIE)).toMatch(/^ailem_signed_in=[0-9a-f-]{36};/);
    expect(setCookie(response, SIGNED_IN_COOKIE)).not.toMatch(/HttpOnly/i);
    // A new value every time: pages tell a later sign-in from this one
    expect(setCookie(await browser.signIn(anna), SIGNED_IN_COOKIE).split(';')[0]).not.toBe(setCookie(response, SIGNED_IN_COOKIE).split(';')[0]);
    expect(browser.jar.has(ATTEMPT)).toBe(false);
  });

  test('exchanges the code from the server with the secret and the verifier', async () => {
    const browser = openBrowser();
    const asked = new URL((await browser.start()).headers.get('location')).searchParams;
    await browser.open(callback, telegram.confirm(`https://x/?${asked}`, anna));
    expect(telegram.tokenRequests).toHaveLength(1);
    const { sent, headers } = telegram.tokenRequests[0];
    expect(headers.get('authorization')).toBe(`Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`);
    expect(sent.get('client_id')).toBe(CLIENT_ID);
    expect(sent.get('redirect_uri')).toBe(asked.get('redirect_uri'));
    expect(createHash('sha256').update(sent.get('code_verifier')).digest('base64url')).toBe(asked.get('code_challenge'));
    expect(String(sent)).not.toContain(CLIENT_SECRET);
  });

  test('creates an account at the first sign-in and opens the same one later', async () => {
    const first = openBrowser(), later = openBrowser();
    await first.signIn({ id: 777, name: 'Yangi Mijoz' });
    await later.signIn({ id: 777, name: 'Yangi Mijoz' });
    const created = world.tables.users.filter(u => String(u.telegram_id) === '777');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ name: 'Yangi Mijoz', bonus_points: 0 });
    for (const browser of [first, later]) {
      expect((await (await browser.open(profile, '/api/me')).json()).user.id).toBe(created[0].id);
    }
  });

  test.each([
    ['orderHistory', '/orders'], ['referrals', '/referrals'], [`product/${PRODUCT}`, `/product/${PRODUCT}`],
    ['/example.com', '/'], ['//example.com', '/'], ['https://example.com', '/'], ['admin', '/']
  ])('returnTo %s opens %s', async (returnTo, href) => {
    expect(goesTo(await openBrowser().signIn(anna, { returnTo }))).toEqual([303, href]);
  });

  test('another customer in the same browser replaces the first one', async () => {
    const browser = openBrowser();
    await browser.signIn(anna);
    await browser.signIn({ id: 43, name: 'Bob' });
    expect((await (await browser.open(profile, '/api/me')).json()).user).toMatchObject({ id: BOB, telegram_id: '43' });
  });

  test('sign-out removes the session and the note for the page', async () => {
    const browser = openBrowser();
    await browser.signIn(anna);
    await browser.open(logout, '/api/auth/logout', { method: 'POST' });
    expect([...browser.jar.keys()]).toEqual([]);
    expect((await browser.open(profile, '/api/me')).status).toBe(401);
  });
});

describe('a sign-in that does not finish changes nothing', () => {
  let before;
  beforeEach(() => { before = structuredClone(world.tables.users); });
  // Bob stays signed in, whatever happens to the attempt
  const bobsBrowser = () => openBrowser({ [SESSION_COOKIE]: cookieOf(BOB).split('=').slice(1).join('=') });
  async function expectNothingChanged(browser, response, error, returnTo) {
    expect(goesTo(response)).toEqual([303, `/login?error=${error}${returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : ''}`]);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(setCookie(response, SESSION_COOKIE)).toBeUndefined();
    expect(setCookie(response, SIGNED_IN_COOKIE)).toBeUndefined();
    expect(world.tables.users).toEqual(before);
    expect((await (await browser.open(profile, '/api/me')).json()).user.id).toBe(BOB);
  }

  test('cancelled in Telegram', async () => {
    const browser = bobsBrowser();
    const state = new URL((await browser.start('?returnTo=referrals')).headers.get('location')).searchParams.get('state');
    const response = await browser.open(callback, `/api/auth/telegram/callback?error=access_denied&state=${state}`);
    await expectNothingChanged(browser, response, 'cancelled', 'referrals');
    expect(browser.jar.has(ATTEMPT)).toBe(false);
    expect(telegram.tokenRequests).toEqual([]);
  });

  test('an answer without an attempt in this browser (somebody else\'s link)', async () => {
    const other = await openBrowser().start();
    const link = telegram.confirm(other.headers.get('location'), anna);
    const browser = bobsBrowser();
    await expectNothingChanged(browser, await browser.open(callback, link), 'expired');
    expect(telegram.tokenRequests).toEqual([]);
  });

  test('an answer to another attempt does not end the current one', async () => {
    const other = await openBrowser().start();
    const link = telegram.confirm(other.headers.get('location'), anna);
    const browser = bobsBrowser();
    const mine = await browser.start();
    await expectNothingChanged(browser, await browser.open(callback, link), 'expired');
    expect(telegram.tokenRequests).toEqual([]);
    expect(goesTo(await browser.open(callback, telegram.confirm(mine.headers.get('location'), { id: 43 })))).toEqual([303, '/']);
  });

  test('the attempt is older than ten minutes, even if the browser kept the cookie', async () => {
    const browser = bobsBrowser();
    const link = telegram.confirm((await browser.start()).headers.get('location'), anna);
    vi.setSystemTime(clock += 601_000);
    await expectNothingChanged(browser, await browser.open(callback, link), 'expired');
    expect(telegram.tokenRequests).toEqual([]);
  });

  test('a changed attempt cookie', async () => {
    const browser = bobsBrowser();
    const link = telegram.confirm((await browser.start()).headers.get('location'), anna);
    const [payload, mac] = decodeURIComponent(browser.jar.get(ATTEMPT)).split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url'));
    browser.jar.set(ATTEMPT, `${Buffer.from(JSON.stringify({ ...claims, returnTo: 'orderHistory' })).toString('base64url')}.${mac}`);
    await expectNothingChanged(browser, await browser.open(callback, link), 'expired');
  });

  test.each([
    ['another error of Telegram', (state) => `error=server_error&state=${state}`],
    ['no code', (state) => `state=${state}`],
    ['an empty code', (state) => `code=&state=${state}`],
    ['an oversized code', (state) => `code=${'a'.repeat(4097)}&state=${state}`],
    ['an unknown code', (state) => `code=unknown&state=${state}`]
  ])('%s', async (_name, query) => {
    const browser = bobsBrowser();
    const state = new URL((await browser.start()).headers.get('location')).searchParams.get('state');
    await expectNothingChanged(browser, await browser.open(callback, `/api/auth/telegram/callback?${query(state)}`), 'failed');
    expect(browser.jar.has(ATTEMPT)).toBe(false);
  });

  const seconds = () => Math.floor(Date.now() / 1000);
  test.each([
    ['for another application', () => ({ aud: '991010102' })],
    ['of another issuer', () => ({ iss: 'https://example.test' })],
    ['that has expired', () => ({ exp: seconds() - 60 })],
    ['issued too long ago', () => ({ iat: seconds() - 400 })],
    ['without an account id', () => ({ id: undefined })],
    ['with a signature of somebody else', () => ({}), { key: strangersKey }]
  ])('a token %s', async (_name, claims, options) => {
    const browser = bobsBrowser();
    await expectNothingChanged(browser, await browser.signIn({ ...anna, ...claims() }, options), 'failed');
  });

  test.each([
    ['cannot be reached', () => { throw new TypeError('network'); }, 'unavailable'],
    ['fails', () => new Response('oops', { status: 502 }), 'unavailable'],
    ['answers with something else', () => new Response('<html>'), 'unavailable'],
    ['answers without a token', () => Response.json({ access_token: 'x' }), 'failed']
  ])('Telegram %s', async (_name, answer, error) => {
    telegram.answer = answer;
    const browser = bobsBrowser();
    await expectNothingChanged(browser, await browser.signIn(anna), error);
  });

  test('the database cannot be reached', async () => {
    const browser = bobsBrowser();
    const link = telegram.confirm((await browser.start()).headers.get('location'), anna);
    m.connect.mockImplementationOnce(() => { throw new Error('offline'); });
    await expectNothingChanged(browser, await browser.open(callback, link), 'unavailable');
  });
});

describe('the same answer twice', () => {
  test('one after the other: the second changes nothing', async () => {
    const browser = openBrowser();
    const link = telegram.confirm((await browser.start()).headers.get('location'), anna);
    await browser.open(callback, link);
    const jar = new Map(browser.jar), users = structuredClone(world.tables.users);
    const again = await browser.open(callback, link);
    expect(goesTo(again)).toEqual([303, '/login?error=expired']);
    expect(browser.jar).toEqual(jar);
    expect(world.tables.users).toEqual(users);
    expect(telegram.tokenRequests).toHaveLength(1);
  });

  test('at once: one sign-in, and the refused one does not undo it', async () => {
    const browser = openBrowser();
    const link = telegram.confirm((await browser.start()).headers.get('location'), { id: 778, name: 'Ikki marta' });
    const answers = await Promise.all([browser.open(callback, link), browser.open(callback, link)]);
    expect(answers.map(goesTo).sort()).toEqual([[303, '/'], [303, '/login?error=failed']]);
    expect(world.tables.users.filter(u => String(u.telegram_id) === '778')).toHaveLength(1);
    expect((await browser.open(profile, '/api/me')).status).toBe(200);
  });

  test('after sign-out it does not sign in again', async () => {
    const browser = openBrowser();
    const link = telegram.confirm((await browser.start()).headers.get('location'), anna);
    await browser.open(callback, link);
    await browser.open(logout, '/api/auth/logout', { method: 'POST' });
    await browser.open(callback, link);
    expect((await browser.open(profile, '/api/me')).status).toBe(401);
  });
});

test('an attempt is not a session, and a session is not an attempt', async () => {
  const browser = openBrowser();
  const asked = await browser.start();
  const thief = openBrowser({ [SESSION_COOKIE]: browser.jar.get(ATTEMPT) });
  expect((await thief.open(profile, '/api/me')).status).toBe(401);
  const swapped = openBrowser({ [ATTEMPT]: cookieOf(ANNA).split('=').slice(1).join('=') });
  const response = await swapped.open(callback, telegram.confirm(asked.headers.get('location'), anna));
  expect(goesTo(response)).toEqual([303, '/login?error=expired']);
});

test('sixty customers behind one address can sign in within a minute', async () => {
  const sharedIp = { headers: { 'x-forwarded-for': '10.41.0.1' } };
  const errors = [];
  for (let i = 0; i < 61; i++) {
    const browser = openBrowser();
    const asked = await browser.open(start, '/api/auth/telegram/start', sharedIp);
    if (i === 60) { expect(goesTo(asked)).toEqual([303, '/login?error=busy']); break; }
    errors.push((await browser.open(callback, telegram.confirm(asked.headers.get('location'), { id: 9000 + i }), sharedIp)).headers.get('location'));
  }
  expect(new Set(errors)).toEqual(new Set(['/']));
});

test('website sign-in leaves an empty phone untouched even if Telegram includes it', async () => {
  world.tables.users[0].phone = null;
  const response = await openBrowser().signIn({ ...anna, phone_number: '998901234567', phone_number_verified: true });
  expect(goesTo(response)).toEqual([303, '/']);
  expect(world.tables.users[0].phone).toBeNull();
});
