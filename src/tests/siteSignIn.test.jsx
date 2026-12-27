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

  test('a customer whose session has ended can sign in again', async () => {
    remember('anna');
    await open();
    expect(router.push).not.toHaveBeenCalled();
    expect(button()).not.toBeNull();
  });
});
