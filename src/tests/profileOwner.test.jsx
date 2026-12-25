// Favorites, phone and referral code when the browser's session already belongs
// to another customer. Real UserProvider, API client and /api/me route; only
// the database is replaced.
import { useContext } from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GET as readMe, PATCH as patchMe } from '../../app/api/me/route';
import { UserContext, UserProvider } from '../context/UserContext';
import { usersAPI } from '../services/api';
import { SESSION_COOKIE, signBearerSession, signSession } from '../lib/customerSession';

const db = vi.hoisted(() => ({ users: {}, from: null, rpc: null }));
vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({ from: (...a) => db.from(...a), rpc: (...a) => db.rpc(...a) }),
}));
vi.mock('../lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));

const secret = 's'.repeat(40);
const ANNA = '11111111-1111-4111-8111-111111111111', BOB = '22222222-2222-4222-8222-222222222222';
let session, answers;

const request = (method, body, headers = {}) => (method === 'GET' ? readMe : patchMe)(new Request('http://localhost/api/me', {
  method,
  headers: { 'content-type': 'application/json', ...(session && { cookie: `${SESSION_COOKIE}=${signSession({ uid: session, tid: db.users[session].telegram_id }, secret)}` }), ...headers },
  body: body && JSON.stringify(body)
}));
const own = (id) => { const { favorites, phone, referred_by } = db.users[id]; return { favorites, phone, referred_by }; };

beforeEach(() => {
  vi.stubEnv('CUSTOMER_SESSION_SECRET', secret);
  localStorage.clear();
  session = ANNA;
  answers = [];
  db.users = {
    [ANNA]: { id: ANNA, telegram_id: '42', favorites: ['a1'], phone: '+998900000001', referred_by: null, referral_code: null, cart: [] },
    [BOB]: { id: BOB, telegram_id: '43', favorites: ['b1'], phone: '+998900000002', referred_by: null, referral_code: null, cart: [] }
  };
  db.from = () => {
    let id;
    const query = {
      select: () => query,
      eq: (_key, value) => { id = value; return query; },
      maybeSingle: async () => ({ data: db.users[id] ? { ...db.users[id] } : null, error: null }),
      update: (fields) => ({ eq: async (_key, value) => { Object.assign(db.users[value], fields); return { error: null }; } })
    };
    return query;
  };
  db.rpc = async (name, args) => {
    const user = db.users[args.p_user_id];
    if (name === 'read_customer_mobile_session') return { data: { ...user }, error: null };
    if (name === 'merge_customer_guest_favorites') user.favorites = [...new Set([...user.favorites, ...args.p_favorites])];
    else if (name === 'attach_customer_referral') { user.referred_by = args.p_code; return { data: true, error: null }; }
    else if (name === 'update_customer_cart') { user.cart = args.p_cart; return { data: args.p_expected !== null, error: null }; }
    else throw new Error(name);
    return { data: null, error: null };
  };
  vi.stubGlobal('fetch', async (_url, { method = 'GET', body, headers } = {}) => {
    const res = await request(method, body && JSON.parse(body), headers);
    if (method === 'PATCH') answers.push(res.status);
    return res;
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function openAsAnna() {
  localStorage.setItem('cachedUser', JSON.stringify({ id: ANNA, telegramId: '42', name: 'Anna' }));
  const page = {};
  const Probe = () => { page.user = useContext(UserContext); return null; };
  render(<UserProvider><Probe /></UserProvider>);
  await waitFor(() => expect(page.user.loading).toBe(false));
  expect(page.user.favorites).toEqual(['a1']);
  return page;
}

describe("a page that still shows Anna while the session is already Bob's", () => {
  test('a favorite', async () => {
    const page = await openAsAnna();
    session = BOB;
    await act(async () => { page.user.toggleFavorite('a2'); });
    await waitFor(() => expect(answers).toEqual([409]));
    expect(own(BOB).favorites).toEqual(['b1']);
    expect(own(ANNA).favorites).toEqual(['a1']);
  });

  test('the phone from checkout', async () => {
    session = BOB;
    await expect(usersAPI.updateSelf({ phone: '+998900000009' }, { customerId: ANNA })).rejects.toMatchObject({ code: 'CUSTOMER_CHANGED', status: 409 });
    expect(own(BOB).phone).toBe('+998900000002');
  });

  test('favorites saved as a guest and merged at sign-in', async () => {
    session = BOB;
    await expect(usersAPI.mergeGuestFavorites(ANNA, ['g1'])).rejects.toMatchObject({ code: 'CUSTOMER_CHANGED' });
    expect(own(BOB).favorites).toEqual(['b1']);
  });

  test('a referral code', async () => {
    const page = await openAsAnna();
    session = BOB;
    await expect(page.user.setReferredBy('FRIEND')).rejects.toMatchObject({ code: 'CUSTOMER_CHANGED' });
    expect(own(BOB).referred_by).toBeNull();
  });
});

test("the customer's own page still saves everything", async () => {
  localStorage.setItem('favorites', '[]');
  const page = await openAsAnna();
  await act(async () => { page.user.toggleFavorite('a2'); });
  await waitFor(() => expect(own(ANNA).favorites).toEqual(['a1', 'a2']));
  await act(async () => { expect(await page.user.setReferredBy('FRIEND')).toBe(true); });
  expect((await usersAPI.updateSelf({ phone: '+998 90 000 00 09' }, { customerId: ANNA })).phone).toBe('+998900000009');
  expect((await usersAPI.mergeGuestFavorites(ANNA, ['g1'])).favorites).toEqual(['a1', 'a2', 'g1']);
  expect(own(BOB)).toEqual({ favorites: ['b1'], phone: '+998900000002', referred_by: null });
});

describe('the server', () => {
  test.each([
    { favorites: ['x'] }, { guestFavorites: ['x'] }, { phone: '+998900000009' }, { referredBy: 'FRIEND' }
  ])('refuses a page opened before this release, which does not say whose change it is: %j', async (body) => {
    const before = own(ANNA);
    const res = await request('PATCH', body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('CUSTOMER_REQUIRED');
    expect(own(ANNA)).toEqual(before);
  });

  test('a refused request changes nothing at all, the cart included', async () => {
    session = BOB;
    const { user } = await (await request('GET')).json();
    const res = await request('PATCH', { cart: [{ id: 'A' }], expectedCartVersion: user.cart_version, phone: '+998900000009' }, { 'x-ailem-customer': ANNA });
    expect(res.status).toBe(409);
    expect(db.users[BOB]).toMatchObject({ cart: [], phone: '+998900000002' });
  });

  test('a cart alone is still checked by its version only', async () => {
    const { user } = await (await request('GET')).json();
    expect((await request('PATCH', { cart: [{ id: 'A' }], expectedCartVersion: user.cart_version })).status).toBe(200);
  });

  test('the app: its token belongs to one customer, so the header is not needed', async () => {
    const authorization = `Bearer ${signBearerSession({ uid: ANNA, tid: '42', sid: '33333333-3333-4333-8333-333333333333' }, secret)}`;
    session = BOB;   // a cookie never decides here
    expect((await request('PATCH', { favorites: ['x'], phone: '+998900000009' }, { authorization })).status).toBe(200);
    expect(own(ANNA)).toMatchObject({ favorites: ['x'], phone: '+998900000009' });
    expect((await request('PATCH', { favorites: ['y'] }, { authorization, 'x-ailem-customer': BOB })).status).toBe(409);
    expect(own(ANNA).favorites).toEqual(['x']);
  });

  test('signed out: sign in first', async () => {
    session = null;
    expect((await request('PATCH', { favorites: ['x'] })).status).toBe(401);
  });
});
