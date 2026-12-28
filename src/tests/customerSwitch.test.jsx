// An open page moves from Anna to Bob while requests are on their way. What is
// clicked in between must neither carry Anna's data into Bob's account nor
// lose Bob's own. Real contexts, API client and /api/me; the database is in memory.
import { useContext } from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GET as readMe, PATCH as saveMe } from '../../app/api/me/route';
import { CartContext, CartProvider } from '../context/CartContext';
import { UserContext, UserProvider } from '../context/UserContext';
import { ANNA, BOB, browserFetch, database, resetWorld, world } from './helpers/twoCustomers';

vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: () => database() }));
vi.mock('../lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));

const [A, B, C, D, G] = ['a', 'b', 'c', 'd', 'e'].map(x => `${x.repeat(8)}-${x.repeat(4)}-4${x.repeat(3)}-8${x.repeat(3)}-${x.repeat(12)}`);
const row = (id) => world.tables.users.find(u => u.id === id);
const line = (id) => ({ id, name: 'x', price: 1000, quantity: 1, stock: 5 });
const lines = (cart) => (cart ?? []).map(l => l.id);
const signIn = (id) => { world.session = id; document.cookie = `ailem_signed_in=${crypto.randomUUID()}; path=/`; };
const send = (req) => (req.method === 'PATCH' ? saveMe(req) : readMe(req));
const real = browserFetch({ '/api/me': send, '/api/auth/logout': () => Response.json({ ok: true }) });

function openPage() {
  const page = { renders: [] };
  const Probe = () => {
    page.user = useContext(UserContext);
    page.cart = useContext(CartContext);
    page.renders.push({ id: page.user.user?.id, favorites: page.user.favorites, cart: lines(page.cart.cartItems) });
    return null;
  };
  page.close = render(<UserProvider><CartProvider><Probe /></CartProvider></UserProvider>).unmount;
  return page;
}
const ready = (page) => waitFor(() => expect(page.user.loading).toBe(false));
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const click = (page, id) => act(async () => { page.user.toggleFavorite(id); });
const event = (name) => act(async () => {
  window.dispatchEvent(name === 'storage' ? new StorageEvent('storage', { key: 'cachedUser' }) : Object.assign(new Event('pageshow'), { persisted: true }));
});

// The next request of this method is answered by the server at once and
// reaches the page after release()
function holdNext(method, change = (response) => response) {
  let used = false, release, reached;
  const gate = new Promise(resolve => { release = resolve; });
  const arrived = new Promise(resolve => { reached = resolve; });
  fetch.mockImplementation(async (url, options = {}) => {
    if (used || url !== '/api/me' || (options.method ?? 'GET') !== method) return real(url, options);
    used = true;
    const response = await real(url, options);
    reached();
    await gate;
    const changed = change(response);
    if (changed instanceof Error) throw changed;
    return changed;
  });
  return { arrived, release: async () => { await act(async () => { release(); }); await settle(); } };
}

async function openAsAnna() {
  signIn(ANNA);
  const page = openPage();
  await ready(page);
  await settle();
  expect(page.user.favorites).toEqual([A]);
  return page;
}
// Bob signs in in another tab, which has finished; the first page learns of it
async function switchToBob(page, name = 'storage') {
  signIn(BOB);
  const other = openPage();
  await ready(other);
  await settle();
  other.close();
  page.renders.length = 0;
  await event(name);
}

beforeEach(() => {
  localStorage.clear();
  resetWorld();
  Object.assign(row(ANNA), { favorites: [A], cart: [line(A)] });
  Object.assign(row(BOB), { favorites: [B], cart: [line(B)] });
  vi.stubGlobal('fetch', vi.fn(real));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  document.cookie = 'ailem_signed_in=; Max-Age=0; path=/';
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('favorites while the profile of the next customer is loading', () => {
  test.each(['storage', 'pageshow'])('a heart (%s) is added to their own list', async (name) => {
    const page = await openAsAnna();
    signIn(BOB);
    const other = openPage();
    await ready(other);
    other.close();
    const late = holdNext('GET');
    page.renders.length = 0;
    await event(name);
    await late.arrived;
    expect(page.user.user.id).toBe(BOB);
    expect(page.user.favorites).toEqual([]);
    await click(page, C);
    expect(page.user.favorites).toEqual([C]);
    await late.release();
    expect(row(BOB).favorites).toEqual([B, C]);
    expect(page.user.favorites).toEqual([B, C]);
    expect(row(ANNA).favorites).toEqual([A]);
    expect(page.renders.filter(r => r.id === BOB && r.favorites.includes(A))).toEqual([]);
  });

  test.each([
    ['a product that is already there stays', [B], [B]],
    ['a heart set and taken back changes nothing', [C, C], [B]],
    ['only the last click of each product counts', [C, D, C], [B, D]]
  ])('%s', async (_name, clicks, expected) => {
    const page = await openAsAnna();
    signIn(BOB);
    const other = openPage();
    await ready(other);
    other.close();
    const late = holdNext('GET');
    await event('storage');
    await late.arrived;
    for (const id of clicks) await click(page, id);
    await late.release();
    expect(row(BOB).favorites).toEqual(expected);
    expect(page.user.favorites).toEqual(expected);
  });

  test.each([
    ['the connection is lost', () => new TypeError('offline')],
    ['the server fails', () => Response.json({}, { status: 500 })]
  ])('and %s: a heart clicked then or later does not replace their list', async (_name, answer) => {
    const page = await openAsAnna();
    signIn(BOB);
    const other = openPage();
    await ready(other);
    other.close();
    const late = holdNext('GET', answer);
    await event('storage');
    await late.arrived;
    await click(page, C);
    await late.release();
    expect(row(BOB).favorites).toEqual([B, C]);
    await click(page, D);
    await settle();
    expect(row(BOB).favorites).toEqual([B, C, D]);
    expect(page.user.favorites).toEqual([B, C, D]);
  });

  test("a click on the page that still shows Anna is not Bob's", async () => {
    const page = await openAsAnna();
    signIn(BOB);
    const late = holdNext('GET');
    await event('pageshow');
    await late.arrived;
    expect(page.user.user.id).toBe(ANNA);
    await click(page, C);
    await late.release();
    expect(page.user.user.id).toBe(BOB);
    expect(page.user.favorites).toEqual([B]);
    expect(row(BOB).favorites).toEqual([B]);
    expect(row(ANNA).favorites).toEqual([A]);
  });
});

describe('favorites before anybody is known', () => {
  test('join the customer who has just signed in', async () => {
    signIn(BOB);
    const late = holdNext('GET');
    const page = openPage();
    await late.arrived;
    await click(page, C);
    await late.release();
    expect(row(BOB).favorites).toEqual([B, C]);
    expect(page.user.favorites).toEqual([B, C]);
  });

  // Anna has come back from Telegram, her profile is on its way, C is clicked
  async function clickBeforeAnna() {
    signIn(ANNA);
    const late = holdNext('GET');
    const page = openPage();
    await late.arrived;
    expect(page.user.user).toBeNull();
    await click(page, C);
    expect(page.user.favorites).toEqual([C]);
    return { page, late };
  }
  async function finishInAnotherTab() {
    const other = openPage();
    await ready(other);
    await settle();
    other.close();
  }
  const expectOnly = (page, id, favorites) => {
    expect(page.user.user.id).toBe(id);
    expect(page.user.favorites).toEqual(favorites);
    expect(row(id).favorites).toEqual(favorites);
  };

  test.each([true, false])('do not join the next customer (their tab has finished: %s)', async (finished) => {
    const { page, late } = await clickBeforeAnna();
    signIn(BOB);
    if (finished) {
      await finishInAnotherTab();
      await event('storage');
    }
    await late.release();
    await ready(page);
    await settle();
    expectOnly(page, BOB, [B]);
    expect(row(ANNA).favorites).toEqual([A]);
  });

  test('join the same customer when another tab has finished this sign-in', async () => {
    const { page, late } = await clickBeforeAnna();
    await finishInAnotherTab();
    const profile = holdNext('GET');
    await late.release();
    await profile.arrived;   // Anna is shown, her favorites are being read
    expect(page.user.user.id).toBe(ANNA);
    expect(page.user.favorites).toEqual([C]);
    await click(page, D);
    await profile.release();
    expectOnly(page, ANNA, [A, C, D]);
  });

  test('do not join the guest after a sign-out in another tab', async () => {
    const { page, late } = await clickBeforeAnna();
    await finishInAnotherTab();
    world.session = null;
    localStorage.removeItem('cachedUser');
    await late.release();
    await ready(page);
    expect(page.user.user.isGuest).toBe(true);
    expect(page.user.favorites).toEqual([]);
    expect(JSON.parse(localStorage.getItem('favorites')) ?? []).toEqual([]);
  });

  test.each([
    ['another heart is theirs', D, [D], [B, C, D]],
    ['a heart left from before is only taken back', C, [], [B, C]]
  ])('clicked after the next sign-in: %s', async (_name, id, shown, expected) => {
    row(BOB).favorites = [B, C];
    const { page, late } = await clickBeforeAnna();
    signIn(BOB);
    await click(page, id);
    expect(page.user.favorites).toEqual(shown);
    await late.release();
    await ready(page);
    await settle();
    expectOnly(page, BOB, expected);
    expect(row(ANNA).favorites).toEqual([A]);
  });

  test('add nothing to the cart of the next customer either', async () => {
    signIn(ANNA);
    const late = holdNext('GET');
    const page = openPage();
    await late.arrived;
    act(() => page.cart.addToCart(line(C)));
    signIn(BOB);
    await late.release();
    await ready(page);
    await settle();
    expect(lines(row(BOB).cart)).toEqual([B]);
    expect(lines(page.cart.cartItems)).toEqual([B]);
  });

  test('taken off the screen by a failed profile, do not come back later', async () => {
    signIn(ANNA);
    const late = holdNext('GET', () => new TypeError('offline'));
    const page = openPage();
    await late.arrived;
    await click(page, C);
    await late.release();
    expect(page.user.favorites).toEqual([]);
    await finishInAnotherTab();
    await event('storage');
    await ready(page);
    await settle();
    expectOnly(page, ANNA, [A]);
  });

  // The page then shows a guest, whose favorites go to whoever signs in next
  test.each([
    ['the connection is lost', () => new TypeError('offline'), BOB, [B, G, D]],
    ['there are too many requests', () => Response.json({ error: 'RATE_LIMITED' }, { status: 429 }), BOB, [B, G, D]],
    ['the session is gone', () => Response.json({ error: 'SESSION_REQUIRED' }, { status: 401 }), BOB, [B, G, D]],
    ['the connection is lost, but Anna comes back', () => new TypeError('offline'), ANNA, [A, G, D]]
  ])('do not join the guest when %s', async (_name, answer, nextCustomer, expected) => {
    localStorage.setItem('favorites', JSON.stringify([G]));
    signIn(ANNA);
    const late = holdNext('GET', answer);
    const page = openPage();
    await late.arrived;
    await click(page, C);
    await late.release();
    expect(page.user.user.isGuest).toBe(true);
    expect(page.user.favorites).toEqual([G]);
    await click(page, D);   // the guest's own
    expect(JSON.parse(localStorage.getItem('favorites'))).toEqual([G, D]);
    page.close();

    signIn(nextCustomer);
    const next = openPage();
    await ready(next);
    await settle();
    expectOnly(next, nextCustomer, expected);
  });
});

describe('saving a favorite', () => {
  test('keeps what the app or another tab has changed since', async () => {
    const page = await openAsAnna();
    row(ANNA).favorites = [A, D];
    await click(page, C);
    await settle();
    expect(row(ANNA).favorites).toEqual([A, D, C]);
    row(ANNA).favorites = [A, D, C, B];
    await click(page, A);
    await settle();
    expect(row(ANNA).favorites).toEqual([D, C, B]);
    expect(page.user.favorites).toEqual([D, C, B]);
  });

  test.each([[[], [B]], [[D], [B, D]]])('an answer for Anna that comes after the switch does not show at Bob, who clicked %j', async (clicks, expected) => {
    const page = await openAsAnna();
    const late = holdNext('PATCH');
    await click(page, C);
    await late.arrived;
    await switchToBob(page);
    await ready(page);
    for (const id of clicks) await click(page, id);
    await late.release();
    expect(row(ANNA).favorites).toEqual([A, C]);
    expect(row(BOB).favorites).toEqual(expected);
    expect(page.user.favorites).toEqual(expected);
  });

  test('a failed save goes out with the next one', async () => {
    const page = await openAsAnna();
    fetch.mockImplementationOnce(async () => { throw new TypeError('offline'); });
    await click(page, C);
    await settle();
    expect(page.user.favorites).toEqual([A, C]);
    expect(row(ANNA).favorites).toEqual([A]);
    await click(page, D);
    await settle();
    expect(row(ANNA).favorites).toEqual([A, C, D]);
  });

  test('clicks made while a save is on its way are saved after it', async () => {
    const page = await openAsAnna();
    const late = holdNext('PATCH');
    await click(page, C);
    await late.arrived;
    await click(page, C);
    await click(page, D);
    await late.release();
    expect(row(ANNA).favorites).toEqual([A, D]);
    expect(page.user.favorites).toEqual([A, D]);
  });

  test('a profile read before a save does not take it off the screen', async () => {
    const page = await openAsAnna();
    let letSave;
    const gate = new Promise(resolve => { letSave = resolve; });
    const profile = holdNext('GET');
    const withProfileHeld = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, options = {}) => {
      if (options.method === 'PATCH') await gate;
      return withProfileHeld(url, options);
    });
    await click(page, C);
    signIn(ANNA);
    await event('pageshow');
    await profile.arrived;   // the server has read [A]
    await act(async () => { letSave(); });
    await settle();
    expect(row(ANNA).favorites).toEqual([A, C]);
    await profile.release();
    expect(page.user.favorites).toEqual([A, C]);
    expect(page.renders.at(-1).favorites).toEqual([A, C]);
    expect(row(ANNA).favorites).toEqual([A, C]);
  });

  test('a heart clicked while the same customer is read again stays on the screen', async () => {
    const page = await openAsAnna();
    const profile = holdNext('GET');
    signIn(ANNA);
    await event('pageshow');
    await profile.arrived;
    await click(page, C);
    await profile.release();
    expect(row(ANNA).favorites).toEqual([A, C]);
    expect(page.user.favorites).toEqual([A, C]);
  });

  test('of a guest keeps what another guest tab has added', async () => {
    world.session = null;
    const page = openPage();
    await ready(page);
    localStorage.setItem('favorites', JSON.stringify([G]));
    await click(page, C);
    expect(JSON.parse(localStorage.getItem('favorites'))).toEqual([G, C]);
    expect(page.user.favorites).toEqual([G, C]);
  });
});

describe('the cart', () => {
  test("is never shown with another customer's lines", async () => {
    const page = await openAsAnna();
    expect(lines(page.cart.cartItems)).toEqual([A]);
    await switchToBob(page);
    await ready(page);
    await settle();
    expect(lines(page.cart.cartItems)).toEqual([B]);
    expect(page.renders.filter(r => r.id === BOB && r.cart.includes(A))).toEqual([]);
  });

  test('a line added while the profile is loading joins their own cart', async () => {
    const page = await openAsAnna();
    signIn(BOB);
    const other = openPage();
    await ready(other);
    await settle();
    other.close();
    const late = holdNext('GET');
    await event('storage');
    await late.arrived;
    act(() => page.cart.addToCart(line(C)));
    await late.release();
    await waitFor(() => expect(lines(row(BOB).cart)).toEqual([B, C]));
    expect(lines(row(ANNA).cart)).toEqual([A]);
  });
});
