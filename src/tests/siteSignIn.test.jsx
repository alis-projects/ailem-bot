// The page after the return from Telegram: the server has set the session and
// left a note (cookie ailem_signed_in). Real provider, API client and login
// page; only the network is replaced.
import { useContext } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import LoginRoute from '../../app/(shop)/login/page';
import { UserContext, UserProvider } from '../context/UserContext';
import { readCart } from '../utils/cartStore';

const router = vi.hoisted(() => ({ push: vi.fn(), query: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(router.query)
}));

const row = (id, more) => ({
  id, telegram_id: `tg-${id}`, name: id, username: id, phone: null, photo_url: null, bonus_points: 15000, referral_code: 'CODE',
  referred_by: null, referrals: 2, total_orders: 3, favorites: ['p1'], cart: [{ id: 'A', quantity: 1 }], role: 'customer', cart_version: 'v1', ...more
});
let session, offline, seen;
const note = () => document.cookie.includes('ailem_signed_in=1');
const leaveNote = () => { document.cookie = 'ailem_signed_in=1; path=/'; };
const cached = () => JSON.parse(localStorage.getItem('cachedUser'));
const remember = (id) => localStorage.setItem('cachedUser', JSON.stringify({ id, telegramId: `tg-${id}`, name: id }));

function openPage(page = null) {
  seen = [];
  let context;
  const Probe = () => {
    context = useContext(UserContext);
    if (context.user) seen.push(context.user.isGuest ? 'guest' : context.user.id);
    return null;
  };
  const view = render(<UserProvider><Probe />{page}</UserProvider>);
  return { ...view, get user() { return context.user; }, get context() { return context; } };
}
const ready = (page) => waitFor(() => expect(page.context.loading).toBe(false));

beforeEach(() => {
  localStorage.clear();
  session = null;
  offline = false;
  router.query = '';
  vi.stubGlobal('fetch', vi.fn(async (url, { method = 'GET' } = {}) => {
    if (offline) throw new TypeError('offline');
    if (url === '/api/auth/logout') { session = null; return Response.json({ ok: true }); }
    if (url !== '/api/me') throw new Error(`unexpected ${method} ${url}`);
    return session ? Response.json({ user: session }) : Response.json({ error: 'SESSION_REQUIRED' }, { status: 401 });
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  document.cookie = 'ailem_signed_in=; Max-Age=0; path=/';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  router.push.mockClear();
});

describe('any page after the return from Telegram', () => {
  test('shows the customer with bonuses, favorites and cart, and drops the note', async () => {
    session = row('anna');
    leaveNote();
    const page = openPage();
    await ready(page);
    expect(page.user).toMatchObject({
      id: 'anna', telegramId: 'tg-anna', isGuest: false, bonusPoints: 15000, referralCode: 'CODE', referrals: 2, totalOrders: 3, phone: '', role: 'customer'
    });
    expect(page.context.favorites).toEqual(['p1']);
    expect(readCart('anna').map(line => line.id)).toEqual(['A']);
    expect(cached()).toMatchObject({ id: 'anna', telegramId: 'tg-anna', isGuest: false });
    expect(seen).not.toContain('guest');
    expect(note()).toBe(false);
  });

  test('replaces the customer who was shown before, without showing them again', async () => {
    remember('anna');
    session = row('bob', { bonus_points: 5, favorites: [] });
    leaveNote();
    const page = openPage();
    await ready(page);
    expect(new Set(seen)).toEqual(new Set(['bob']));
    expect(page.user.bonusPoints).toBe(5);
    expect(page.context.favorites).toEqual([]);
    expect(cached().id).toBe('bob');
    expect(readCart('anna')).toEqual([]);
  });

  test('without a connection waits as a guest and finishes at the next opening', async () => {
    remember('anna');
    session = row('bob');
    offline = true;
    leaveNote();
    const first = openPage();
    await ready(first);
    expect(new Set(seen)).toEqual(new Set(['guest']));
    expect(note()).toBe(true);
    first.unmount();
    offline = false;
    const next = openPage();
    await ready(next);
    expect(next.user.id).toBe('bob');
    expect(note()).toBe(false);
  });

  test('a note without a session is dropped', async () => {
    leaveNote();
    const page = openPage();
    await ready(page);
    expect(page.user.isGuest).toBe(true);
    expect(note()).toBe(false);
  });

  test('sign-out also drops a note that is still there', async () => {
    remember('anna');
    session = row('anna');
    const page = openPage();
    await ready(page);
    leaveNote();
    offline = true;
    act(() => page.context.logout());
    expect(note()).toBe(false);
  });

  test.each([
    ['a guest', () => {}, 'guest'],
    ['the previous customer', () => { remember('anna'); session = row('anna'); }, 'anna']
  ])('a page the browser kept for the Back button and that still shows %s follows the new customer', async (_name, prepare, shown) => {
    prepare();
    const page = openPage();
    await ready(page);
    expect(seen.at(-1)).toBe(shown);
    remember('bob');
    session = row('bob');
    const back = (persisted) => act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })); });
    await back(false);
    expect(seen.at(-1)).toBe(shown);
    await back(true);
    await waitFor(() => expect(page.user.id).toBe('bob'));
  });
});

describe('login page', () => {
  const open = async (query = '', configured = true) => {
    router.query = query;
    vi.stubEnv('TELEGRAM_OIDC_CLIENT_ID', configured ? '991010101' : '');
    vi.stubEnv('TELEGRAM_OIDC_CLIENT_SECRET', 'synthetic-client-secret');
    vi.stubEnv('CUSTOMER_SESSION_SECRET', 's'.repeat(40));
    const page = openPage(<LoginRoute />);
    await ready(page);
    return page;
  };
  const button = () => screen.queryByRole('link', { name: /Telegram orqali kirish/ });
  afterEach(() => vi.unstubAllEnvs());

  test.each([
    ['', '/api/auth/telegram/start?returnTo=home'],
    ['returnTo=orderHistory', '/api/auth/telegram/start?returnTo=orderHistory'],
    ['returnTo=product/42', '/api/auth/telegram/start?returnTo=product%2F42'],
    ['returnTo=/example.com', '/api/auth/telegram/start?returnTo=home']
  ])('%s: the button starts the sign-in', async (query, href) => {
    await open(query);
    expect(button()).toHaveAttribute('href', href);
    expect(document.querySelector('script[src*="telegram"]')).toBeNull();
  });

  test('without the settings of Telegram there is no button, and guests can go on', async () => {
    await open('returnTo=referrals', false);
    expect(button()).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('vaqtincha');
    fireEvent.click(screen.getByText('Mehmon sifatida davom etish'));
    expect(router.push).toHaveBeenCalledWith('/referrals');
  });

  test.each([
    ['cancelled', 'bekor'], ['expired', 'muddati'], ['failed', 'Qayta urinib'], ['unavailable', 'vaqtincha'], ['busy', 'Birozdan keyin']
  ])('error %s is explained and can be repeated', async (error, text) => {
    await open(`error=${error}`);
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(button()).not.toBeNull();
  });

  test.each(['constructor', '<b>x</b>', ''])('unknown error %s shows nothing of the address', async (error) => {
    await open(`error=${encodeURIComponent(error)}`);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('the answer came twice and the second was refused: the finished sign-in goes on', async () => {
    session = row('anna');
    leaveNote();
    await open('error=expired&returnTo=orderHistory');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/orders'));
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  test('the same when another tab finishes the sign-in first', async () => {
    signIn(row('anna'), 'n1');
    const late = holdNext('GET');
    router.query = 'error=expired&returnTo=orderHistory';
    const page = openPage(<LoginRoute />);
    await late.arrived;
    await ready(openPage());
    await late.release();
    await ready(page);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/orders'));
  });

  test('a customer whose session has ended can sign in again', async () => {
    remember('anna');
    await open();
    expect(router.push).not.toHaveBeenCalled();
    expect(button()).not.toBeNull();
  });
});

test('a refused session does not restore the previous customer', async () => {
  session = row('anna', {phone:'TEST_PHONE'});
  leaveNote();
  const previous = openPage();
  await ready(previous);
  previous.unmount();
  leaveNote();
  session = null;
  const page = openPage();
  await ready(page);
  expect([page.user.id, page.user.phone, cached()?.id]).not.toContain('anna');
  expect(page.user.isGuest).toBe(true);
  expect(cached()).toBeNull();
});

test('a delayed first sign-in cannot replace a completed second one', async () => {
  leaveNote();
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  fetch.mockImplementationOnce(() => waiting);
  const first = openPage();
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  session = row('bob', {cart: [{id:'B', quantity:1}]});
  leaveNote();
  const second = openPage();
  await ready(second);
  expect(cached().id).toBe('bob');
  await act(async () => {
    window.dispatchEvent(new StorageEvent('storage',{key:'cachedUser'}));
    release(Response.json({ user: row('anna') }));
  });
  await ready(first);
  expect([cached().id,first.user.id,readCart('bob').map(i=>i.id)]).toEqual(['bob','bob',['B']]);
});

// The server answers at once, the page gets the answer only after release()
function holdNext(method, answer = null) {
  const real = fetch.getMockImplementation();
  let release, reached;
  const gate = new Promise(resolve => { release = resolve; });
  const arrived = new Promise(resolve => { reached = resolve; });
  let used = false;
  fetch.mockImplementation(async (url, options = {}) => {
    if (used || url !== '/api/me' || (options.method ?? 'GET') !== method) return real(url, options);
    used = true;
    const response = answer ?? await real(url, options);
    reached();
    await gate;
    if (response instanceof Error) throw response;
    return response;
  });
  return { arrived, release: () => act(async () => { release(); }) };
}
const signIn = (customer, value) => { session = customer; document.cookie = `ailem_signed_in=${value}; path=/`; };
const guestFavorites = () => JSON.parse(localStorage.getItem('favorites'));
const patches = () => fetch.mock.calls.filter(([, options]) => options?.method === 'PATCH');
const bob = () => row('bob', { phone: 'BOB_PHONE', favorites: ['b1'], cart: [{ id: 'B', quantity: 1 }] });
function expectBob(page) {
  expect(page.user).toMatchObject({ id: 'bob', phone: 'BOB_PHONE' });
  expect(page.context.favorites).toEqual(expect.arrayContaining(['b1']));
  expect(page.context.favorites).not.toContain('p1');
  expect(cached().id).toBe('bob');
  expect(readCart('bob').map(line => line.id)).toEqual(['B']);
  expect(readCart('anna')).toEqual([]);
  expect(document.cookie).not.toContain('ailem_signed_in');
}

describe('an answer that comes after the customer has changed', () => {
  test.each([
    ['the profile', () => null],
    ['a refusal', () => Response.json({ error: 'SESSION_REQUIRED' }, { status: 401 })],
    ['a lost connection', () => new TypeError('offline')]
  ])('%s of a sign-in, when another tab has finished a later one', async (_name, answer) => {
    signIn(row('anna'), 'n1');
    const late = holdNext('GET', answer());
    const first = openPage();
    await late.arrived;
    signIn(bob(), 'n2');
    await ready(openPage());
    await late.release();
    await ready(first);
    expectBob(first);
  });

  test.each([
    ['the profile', () => null],
    ['a refusal', () => Response.json({ error: 'SESSION_REQUIRED' }, { status: 401 })],
    ['a lost connection', () => new TypeError('offline')]
  ])('%s of a sign-in, when no page has opened the later one yet', async (_name, answer) => {
    signIn(row('anna'), 'n1');
    const late = holdNext('GET', answer());
    const first = openPage();
    await late.arrived;
    signIn(bob(), 'n2');
    await late.release();
    await ready(first);
    expect(seen).not.toContain('anna');
    expectBob(first);
  });

  test.each([true, false])('the merge of guest favorites (later sign-in finished by another tab: %s)', async (finished) => {
    localStorage.setItem('favorites', '["g1"]');
    signIn(row('anna'), 'n1');
    const late = holdNext('PATCH');
    const first = openPage();
    await late.arrived;
    signIn(bob(), 'n2');
    if (finished) await ready(openPage());
    await late.release();
    await ready(first);
    expectBob(first);
  });

  test('the merge of guest favorites leaves the list of the next guest alone', async () => {
    localStorage.setItem('favorites', '["g1"]');
    signIn(row('anna'), 'n1');
    const late = holdNext('PATCH');
    const first = openPage();
    await late.arrived;
    const other = openPage();
    await ready(other);
    act(() => other.context.logout());
    localStorage.setItem('favorites', '["g1","g2"]');
    await late.release();
    await ready(first);
    expect(first.user.isGuest).toBe(true);
    expect(cached()).toBeNull();
    expect(guestFavorites()).toEqual(['g1', 'g2']);
  });

  test.each([
    ['GET', 'the profile', false], ['GET', 'the profile', true], ['PATCH', 'the merge of guest favorites', false], ['PATCH', 'the merge of guest favorites', true]
  ])('%s: %s of a customer restored from this browser (later sign-in finished by another tab: %s)', async (method, _name, finished) => {
    remember('anna');
    session = row('anna');
    localStorage.setItem('favorites', '["g1"]');
    const late = holdNext(method);
    const first = openPage();
    await late.arrived;
    signIn(bob(), 'n2');
    if (finished) await ready(openPage());
    await late.release();
    await ready(first);
    expect(patches().map(([, options]) => options.headers['X-Ailem-Customer'])).toEqual(method === 'GET' ? ['bob'] : ['anna', 'bob']);
    expectBob(first);
  });

  test('an older profile of the same customer, who has signed out and in again', async () => {
    remember('anna');
    session = row('anna');
    const late = holdNext('GET');
    const first = openPage();
    await late.arrived;
    act(() => first.context.logout());
    signIn(row('anna', { bonus_points: 5 }), 'n2');
    await ready(openPage());
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'cachedUser' })); });
    await ready(first);
    await late.release();
    expect(first.user).toMatchObject({ id: 'anna', bonusPoints: 5 });
    expect(cached().bonusPoints).toBe(5);
  });
});

describe('sign-out while the profile is loading', () => {
  const expectGuest = (page) => {
    expect(page.user.isGuest).toBe(true);
    expect(page.context.loading).toBe(false);
    expect(cached()).toBeNull();
    expect(readCart('anna')).toEqual([]);
    expect(guestFavorites()).toEqual(['g1']);
    expect(page.context.favorites).toEqual(['g1']);
    expect(patches()).toEqual([]);
  };
  beforeEach(() => localStorage.setItem('favorites', '["g1"]'));

  test('in this tab', async () => {
    remember('anna');
    session = row('anna');
    const late = holdNext('GET');
    const page = openPage();
    await late.arrived;
    act(() => page.context.logout());
    expect(page.context.loading).toBe(false);
    const guest = page.user.id;
    await new Promise(resolve => setTimeout(resolve, 5));   // guest ids are times
    await late.release();
    expectGuest(page);
    expect(page.user.id).toBe(guest);
  });

  test('in another tab, before a sign-in is finished here', async () => {
    signIn(row('anna'), 'n1');
    const late = holdNext('GET');
    const page = openPage();
    await late.arrived;
    // what logout() leaves behind
    document.cookie = 'ailem_signed_in=; Max-Age=0; path=/';
    session = null;
    await late.release();
    await ready(page);
    expectGuest(page);
  });
});

test('two tabs finish the same sign-in at once: one customer, the guest cart joins once', async () => {
  localStorage.setItem('guestCart', '[{"id":"G","quantity":2}]');
  localStorage.setItem('favorites', '["g1"]');
  signIn(row('anna', { cart: [] }), 'n1');
  const late = holdNext('GET');
  const first = openPage();
  await late.arrived;
  const second = openPage();
  await ready(second);
  await late.release();
  await ready(first);
  for (const page of [first, second]) expect(page.user.id).toBe('anna');
  expect(readCart('anna').map(line => [line.id, line.quantity])).toEqual([['G', 2]]);
  expect(readCart(null)).toEqual([]);
});

test('a refused session keeps the guest cart and favorites', async () => {
  remember('anna');
  localStorage.setItem('guestCart', '[{"id":"G","quantity":2}]');
  localStorage.setItem('favorites', '["g1"]');
  leaveNote();
  const page = openPage();
  await ready(page);
  expect(page.user.isGuest).toBe(true);
  expect(readCart(null).map(line => line.id)).toEqual(['G']);
  expect(page.context.favorites).toEqual(['g1']);
});

test('Back before the sign-in was finished: the kept page finishes it', async () => {
  remember('anna');
  session = row('anna');
  const page = openPage();
  await ready(page);
  signIn(bob(), 'n2');
  await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
  await waitFor(() => expect(page.user.id).toBe('bob'));
  expectBob(page);
});
