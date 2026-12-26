// The website cart against the account cart that the app and other tabs also
// change. Real providers and API client; only the network is replaced.
import { useContext } from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { UserContext, UserProvider } from '../context/UserContext';
import { CartContext, CartProvider } from '../context/CartContext';

const ANNA = 'customer-anna', BOB = 'customer-bob';
const line = (id, quantity = 1, more = {}) => ({
  id, name: `Mahsulot ${id}`, price: 1000, quantity, stock: 100,
  selectedColor: null, selectedSize: null, variantId: null, cartItemId: `row-${id}`, ...more
});
const product = (id) => ({ id, name: `Mahsulot ${id}`, price: 1000, stock: 100 });
const amounts = (cart) => Object.fromEntries(cart.map(i => [i.id, i.quantity]));
const stored = (key) => JSON.parse(localStorage.getItem(key) ?? 'null');

// The same rules as app/api/me (cartConflictAndCancelRoutes / localdb tests
// check the real one).
function fakeServer() {
  const accounts = Object.fromEntries([ANNA, BOB].map(id => [id, { cart: [], applied: new Set() }]));
  const server = {
    signedIn: ANNA, accounts, patches: [], before: null, fail: null, slow: null,
    get cart() { return accounts[ANNA].cart; },
    set cart(cart) { accounts[ANNA].cart = cart; }
  };
  const version = (id) => JSON.stringify([id, accounts[id].cart]);
  const profile = (id) => ({ id, telegram_id: '42', favorites: [], cart: accounts[id].cart, cart_version: version(id) });
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  server.fetch = vi.fn(async (url, { method = 'GET', body } = {}) => {
    if (url === '/api/auth/logout') { server.signedIn = null; return json({}); }
    if (url === '/api/auth/telegram-login') {
      server.signedIn = JSON.parse(body).id;
      return json({ user: { id: server.signedIn, telegramId: '42', favorites: [], cart: accounts[server.signedIn].cart } });
    }
    if (url !== '/api/me') throw new Error(`unexpected ${url}`);
    const mode = server.fail;
    if (mode === 'offline') throw new TypeError('offline');
    if (!server.signedIn) return json({ error: 'SESSION_REQUIRED' }, 401);
    const id = server.signedIn;
    if (method === 'GET') return json({ user: profile(id) });
    const sent = JSON.parse(body);
    if (!sent.cart) return json({ user: profile(id) });
    server.patches.push(sent);
    if (sent.expectedCartVersion === undefined) return json({ error: 'CART_VERSION_REQUIRED' }, 400);
    server.before?.();
    const account = accounts[id];
    let applied;
    if (sent.cartOperationId && account.applied.has(sent.cartOperationId)) applied = false;
    else if (sent.expectedCartVersion !== version(id)) {
      return json({ error: 'CART_CONFLICT' }, 409);
    } else {
      account.cart = sent.cart;
      if (sent.cartOperationId) { account.applied.add(sent.cartOperationId); applied = true; }
    }
    const answer = json({ user: profile(id), cartOperationApplied: applied });
    if (mode === 'lose-response') throw new TypeError('connection reset');
    if (server.slow) await server.slow;
    return answer;
  });
  return server;
}

let server;
function openTab() {
  const tab = {};
  const Probe = () => {
    tab.user = useContext(UserContext);
    tab.cart = useContext(CartContext);
    return null;
  };
  const view = render(<UserProvider><CartProvider><Probe /></CartProvider></UserProvider>);
  tab.close = view.unmount;
  tab.items = () => amounts(tab.cart.cartItems);
  tab.row = (id) => tab.cart.cartItems.find(i => i.id === id).cartItemId;
  return tab;
}
// jsdom does not tell «other tabs» of the same window about storage changes
const tellOtherTabs = (key) => act(async () => {
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }));
});
const until = (check) => waitFor(check, { timeout: 4000 });
const settle = (ms = 700) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const signedInBefore = (id = ANNA) => localStorage.setItem('cachedUser', JSON.stringify({ id, telegramId: '42', name: 'A' }));
const login = (tab, id = ANNA) => act(async () => { await tab.user.loginWithTelegram({ id }); });
async function openSignedIn(cart) {
  server.cart = cart;
  signedInBefore();
  const tab = openTab();
  await until(() => expect(tab.items()).toEqual(amounts(cart)));
  await settle(50);
  return tab;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  server = fakeServer();
  vi.stubGlobal('fetch', server.fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('signing in with a guest cart', () => {
  beforeEach(() => {
    server.signedIn = null;
    server.cart = [line('A', 1), line('B', 1)];
    localStorage.setItem('cart', JSON.stringify([line('A', 2, { cartItemId: 'guest-A' }), line('G', 1)]));
  });
  const merged = { A: 3, B: 1, G: 1 };

  test('adds it to the account cart once and empties the guest copy', async () => {
    const tab = openTab();
    await login(tab);
    await until(() => expect(amounts(server.cart)).toEqual(merged));
    await settle();
    expect(amounts(server.cart)).toEqual(merged);
    expect(tab.items()).toEqual(merged);
    expect(stored('cart') ?? []).toEqual([]);
  });

  test('keeps a line the app adds at the same moment', async () => {
    server.before = () => { server.before = null; server.cart = [...server.cart, line('APP', 4)]; };
    const tab = openTab();
    await login(tab);
    await until(() => expect(amounts(server.cart)).toEqual({ ...merged, APP: 4 }));
    await until(() => expect(tab.items()).toEqual({ ...merged, APP: 4 }));
  });

  test('is not added twice when the answer is lost and the page is opened again', async () => {
    server.fail = 'lose-response';
    const tab = openTab();
    await login(tab);
    await until(() => expect(amounts(server.cart)).toEqual(merged));
    await settle(50);
    tab.close();
    server.fail = null;
    const again = openTab();
    await settle();
    expect(amounts(server.cart)).toEqual(merged);
    expect(again.items()).toEqual(merged);
  });

  test('does not bring back a line deleted in the app after a lost answer', async () => {
    server.fail = 'lose-response';
    const tab = openTab();
    await login(tab);
    await until(() => expect(amounts(server.cart)).toEqual(merged));
    await settle(50);
    tab.close();
    server.cart = server.cart.filter(i => i.id !== 'G');
    server.fail = null;
    const again = openTab();
    await settle();
    expect(amounts(server.cart)).toEqual({ A: 3, B: 1 });
    expect(again.items()).toEqual({ A: 3, B: 1 });
  });

  test('waits for the connection when the merge never reached the server', async () => {
    server.fail = 'offline';
    const tab = openTab();
    await login(tab);
    await settle(50);
    expect(tab.items()).toEqual(merged);
    expect(tab.cart.syncFailed).toBe(true);
    tab.close();
    server.fail = null;
    openTab();
    await until(() => expect(amounts(server.cart)).toEqual(merged));
  });

  test('a line deleted here while its merge is unanswered stays deleted', async () => {
    server.fail = 'lose-response';
    const tab = openTab();
    await login(tab);
    await until(() => expect(tab.cart.syncFailed).toBe(true));
    act(() => tab.cart.removeFromCart(tab.row('G')));
    server.fail = null;
    await until(() => expect(amounts(server.cart)).toEqual({ A: 3, B: 1 }));
    expect(tab.items()).toEqual({ A: 3, B: 1 });
  });

  test('lines above the order limit stay in the guest cart', async () => {
    server.cart = Array.from({ length: 49 }, (_, i) => line(`S${i}`));
    const tab = openTab();
    await login(tab);
    await until(() => expect(server.cart).toHaveLength(50));
    await settle(50);
    expect(tab.cart.leftOutLines).toBe(1);
    // not in `cart`: after a rollback the previous release would save it over the account cart
    expect(stored('cart') ?? []).toEqual([]);
    act(() => tab.cart.removeFromCart(tab.row('S0')));
    await until(() => expect(server.cart.map(i => i.id)).toContain('G'));
    await until(() => expect(tab.cart.leftOutLines).toBe(0));
  });

  test('lines above the order limit do not go to another customer after the session expired', async () => {
    server.cart = Array.from({ length: 50 }, (_, i) => line(`S${i}`));
    const tab = openTab();
    await login(tab);
    await settle(50);
    expect(tab.cart.leftOutLines).toBe(2);
    server.signedIn = null;
    await login(tab, BOB);
    await settle();
    expect(amounts(server.accounts[BOB].cart)).toEqual({});
    expect(tab.cart.leftOutLines).toBe(0);
  });
});

describe('changes from the app and other tabs', () => {
  test("opening the site does not put this browser's old copy over the account cart", async () => {
    await openSignedIn([line('A', 1)]).then(tab => tab.close());
    server.cart = [line('APP', 2)];
    const tab = openTab();
    await until(() => expect(tab.items()).toEqual({ APP: 2 }));
    await settle();
    expect(amounts(server.cart)).toEqual({ APP: 2 });
  });

  test('the copy kept by the previous website release does not win either', async () => {
    localStorage.setItem('cart', JSON.stringify([line('OLD', 1)]));
    const tab = await openSignedIn([line('APP', 2)]);
    await settle();
    expect(amounts(server.cart)).toEqual({ APP: 2 });
    expect(tab.items()).toEqual({ APP: 2 });
  });

  test('an open tab keeps what the app added when it saves its own change', async () => {
    const tab = await openSignedIn([line('A', 1), line('B', 1)]);
    server.cart = [line('A', 1), line('B', 5), line('APP', 1)];
    act(() => tab.cart.updateQuantity(tab.row('A'), 3));
    await until(() => expect(amounts(server.cart)).toEqual({ A: 3, B: 5, APP: 1 }));
    await until(() => expect(tab.items()).toEqual({ A: 3, B: 5, APP: 1 }));
  });

  test('a change is saved with one request when nobody else changed the cart', async () => {
    const tab = await openSignedIn([line('A', 1)]);
    server.fetch.mockClear();
    act(() => tab.cart.updateQuantity(tab.row('A'), 2));
    act(() => tab.cart.updateQuantity(tab.row('A'), 3));
    await until(() => expect(amounts(server.cart)).toEqual({ A: 3 }));
    await settle(50);
    expect(server.fetch).toHaveBeenCalledTimes(1);
  });

  test('coming back to the tab shows what changed in the app', async () => {
    const tab = await openSignedIn([line('A', 1)]);
    server.cart = [line('APP', 1)];
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await until(() => expect(tab.items()).toEqual({ APP: 1 }));
    expect(server.patches).toEqual([]);
  });

  test('two tabs of one customer keep both additions', async () => {
    const one = await openSignedIn([line('A', 1)]);
    const two = openTab();
    await until(() => expect(two.items()).toEqual({ A: 1 }));
    act(() => one.cart.addToCart(product('ONE')));
    act(() => two.cart.addToCart(product('TWO')));
    await until(() => expect(amounts(server.cart)).toEqual({ A: 1, ONE: 1, TWO: 1 }));
    await tellOtherTabs('accountCart');
    expect(one.items()).toEqual({ A: 1, ONE: 1, TWO: 1 });
    expect(two.items()).toEqual({ A: 1, ONE: 1, TWO: 1 });
  });

  test('two guest tabs keep both additions', async () => {
    server.signedIn = null;
    const one = openTab(), two = openTab();
    await settle(20);
    act(() => one.cart.addToCart(product('ONE')));
    act(() => two.cart.addToCart(product('TWO')));
    expect(amounts(stored('cart'))).toEqual({ ONE: 1, TWO: 1 });
    await tellOtherTabs('cart');
    expect(one.items()).toEqual({ ONE: 1, TWO: 1 });
  });

  test('a change made while a save is on its way is saved too', async () => {
    const tab = await openSignedIn([line('A', 1)]);
    let answer;
    server.slow = new Promise(resolve => { answer = resolve; });
    act(() => tab.cart.updateQuantity(tab.row('A'), 2));
    await until(() => expect(amounts(server.cart)).toEqual({ A: 2 }));
    act(() => tab.cart.updateQuantity(tab.row('A'), 3));
    server.slow = null;
    await act(async () => answer());
    expect(tab.items()).toEqual({ A: 3 });
    await until(() => expect(amounts(server.cart)).toEqual({ A: 3 }));
  });

  test('the same product added under its variant id is one line', async () => {
    const tab = await openSignedIn([line('A', 1, { variantId: 'v1', selectedColor: 'Oq', selectedSize: 'L' })]);
    act(() => tab.cart.addToCart(product('A'), 1, 'Oq', 'L', null, 'v1'));
    act(() => tab.cart.addToCart(product('A'), 1, 'Oq', 'M', null, 'v2'));
    await until(() => expect(server.cart.map(i => [i.variantId, i.quantity])).toEqual([['v1', 2], ['v2', 1]]));
  });
});

// The previous release writes its copy of the account cart to `cart` on every
// change, also in a tab left open or after a rollback, and saves it without a
// version. That copy must never be added to the account cart.
describe('next to the previous website release', () => {
  const oldReleaseSaves = (cart) => {
    localStorage.setItem('cart', JSON.stringify(cart));
    server.cart = cart;
  };

  test('A: a change in an old open tab is not doubled in the new one', async () => {
    const tab = await openSignedIn([line('A', 1)]);
    oldReleaseSaves([line('A', 2)]);
    await tellOtherTabs('cart');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await until(() => expect(tab.items()).toEqual({ A: 2 }));
    tab.close();
    const again = openTab();
    await settle();
    expect(amounts(server.cart)).toEqual({ A: 2 });
    expect(again.items()).toEqual({ A: 2 });
  });

  test('C: release, rollback, release again', async () => {
    await openSignedIn([line('A', 1)]).then(tab => tab.close());
    oldReleaseSaves([line('A', 2), line('B', 1)]);
    const tab = openTab();
    await settle();
    expect(amounts(server.cart)).toEqual({ A: 2, B: 1 });
    expect(tab.items()).toEqual({ A: 2, B: 1 });
    expect(stored('cart') ?? []).toEqual([]);
  });

  test('a line deleted in the app does not come back from the old copy', async () => {
    await openSignedIn([line('A', 1)]).then(tab => tab.close());
    oldReleaseSaves([line('A', 1), line('B', 1)]);
    server.cart = [line('A', 1)];
    const tab = openTab();
    await settle();
    expect(amounts(server.cart)).toEqual({ A: 1 });
    expect(tab.items()).toEqual({ A: 1 });
  });

  test('signing in again after the session expired does not add the old copy', async () => {
    const tab = await openSignedIn([line('A', 1)]);
    oldReleaseSaves([line('A', 2)]);
    server.signedIn = null;
    await login(tab);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(amounts(server.cart)).toEqual({ A: 2 });
    expect(tab.items()).toEqual({ A: 2 });
  });

  // After a logout nobody can tell whose cart an old tab writes
  describe('an old tab that writes after a logout here', () => {
    const oldTabWrites = (cart) => localStorage.setItem('cart', JSON.stringify(cart));   // its own save is refused: 401
    const signedOut = async () => {
      const tab = await openSignedIn([line('A', 2)]);
      await act(async () => tab.user.logout());
      return tab;
    };

    test('the next customer does not get that cart', async () => {
      const tab = await signedOut();
      oldTabWrites([line('A', 3)]);
      await tellOtherTabs('cart');
      expect(tab.items()).toEqual({});
      await login(tab, BOB);
      await settle();
      expect(amounts(server.accounts[BOB].cart)).toEqual({});
      expect(tab.items()).toEqual({});
    });

    test('a line deleted in the app meanwhile does not come back, others are not doubled', async () => {
      const tab = await signedOut();
      server.cart = [line('B', 1)];
      oldTabWrites([line('A', 3), line('B', 1)]);
      await login(tab);
      await settle();
      expect(amounts(server.cart)).toEqual({ B: 1 });
    });

    test('what the guest adds here is still merged, once', async () => {
      const tab = await signedOut();
      act(() => tab.cart.addToCart(product('G')));
      expect(amounts(stored('cart'))).toEqual({ G: 1 });   // what the previous release reads after a rollback
      oldTabWrites([line('A', 3)]);
      const again = openTab();
      await until(() => expect(again.items()).toEqual({ G: 1 }));
      await login(again);
      await until(() => expect(amounts(server.cart)).toEqual({ A: 2, G: 1 }));
      await settle();
      expect(amounts(server.cart)).toEqual({ A: 2, G: 1 });
    });

    test('a customer signed in by the previous release does not see it either', async () => {
      const tab = await signedOut();
      tab.close();
      oldTabWrites([line('A', 3)]);
      signedInBefore(BOB);
      server.signedIn = BOB;
      server.fail = 'offline';
      const again = openTab();
      await settle(50);
      expect(again.items()).toEqual({});
    });
  });

  test('a guest keeps the cart through a rollback and back', async () => {
    server.signedIn = null;
    const tab = openTab();
    await until(() => expect(tab.user.user?.isGuest).toBe(true));
    act(() => tab.cart.addToCart(product('A')));
    tab.close();
    expect(amounts(stored('cart'))).toEqual({ A: 1 });   // what the previous release reads
    localStorage.setItem('cart', JSON.stringify([...stored('cart'), line('B', 2)]));
    const again = openTab();
    await until(() => expect(again.items()).toEqual({ A: 1, B: 2 }));
  });
});

describe('deleted lines', () => {
  test.each(['lose-response', 'offline'])('the last line stays deleted after a reload (%s)', async (mode) => {
    const tab = await openSignedIn([line('A', 1)]);
    server.fail = mode;
    act(() => tab.cart.removeFromCart(tab.row('A')));
    await until(() => expect(tab.cart.syncFailed).toBe(true));
    tab.close();
    server.fail = null;
    const again = openTab();
    expect(again.items()).toEqual({});
    await until(() => expect(server.cart).toEqual([]));
    await settle();
    expect(again.items()).toEqual({});
  });

  test.each(['retry', 'reload', 'another change'])('an added line the app has deleted since a lost answer stays deleted (%s)', async (how) => {
    let tab = await openSignedIn([line('A', 1)]);
    server.fail = 'lose-response';
    act(() => tab.cart.addToCart(product('B')));
    await until(() => expect(tab.cart.syncFailed).toBe(true));
    expect(amounts(server.cart)).toEqual({ A: 1, B: 1 });
    server.fail = null;
    server.cart = [line('A', 1), line('APP', 1)];
    if (how === 'retry') await act(async () => { await tab.cart.retrySync(); });
    if (how === 'reload') { tab.close(); tab = openTab(); }
    if (how === 'another change') act(() => tab.cart.updateQuantity(tab.row('A'), 4));
    const expected = { A: how === 'another change' ? 4 : 1, APP: 1 };
    await until(() => expect(tab.items()).toEqual(expected));
    await settle();
    expect(amounts(server.cart)).toEqual(expected);
  });

  test('an added line that never reached the server is saved by a retry', async () => {
    const tab = await openSignedIn([line('A', 1)]);
    server.fail = 'offline';
    act(() => tab.cart.addToCart(product('B')));
    await until(() => expect(tab.cart.syncFailed).toBe(true));
    server.fail = null;
    server.cart = [line('A', 1), line('APP', 1)];
    await act(async () => { await tab.cart.retrySync(); });
    expect(amounts(server.cart)).toEqual({ A: 1, APP: 1, B: 1 });
    expect(tab.items()).toEqual({ A: 1, APP: 1, B: 1 });
  });

  test('a failed save is reported and can be retried', async () => {
    const tab = await openSignedIn([line('A', 1)]);
    server.fail = 'offline';
    act(() => tab.cart.updateQuantity(tab.row('A'), 2));
    await until(() => expect(tab.cart.syncFailed).toBe(true));
    server.fail = null;
    await act(async () => { await tab.cart.retrySync(); });
    expect(tab.cart.syncFailed).toBe(false);
    expect(amounts(server.cart)).toEqual({ A: 2 });
  });
});

describe('after a paid order', () => {
  const paid = [{ productId: 'A', variantId: null, color: null, size: null, quantity: 2 }, { productId: 'B', quantity: 1 }];

  test('only the paid quantities go, once', async () => {
    const tab = await openSignedIn([line('A', 2), line('B', 1)]);
    server.cart = [line('A', 3), line('B', 1), line('APP', 1)]; // one more A and a new line from the app
    act(() => tab.cart.clearPaidOrder('ORD-1', paid));
    await until(() => expect(amounts(server.cart)).toEqual({ A: 1, APP: 1 }));
    await until(() => expect(tab.items()).toEqual({ A: 1, APP: 1 }));
    act(() => tab.cart.clearPaidOrder('ORD-1', paid)); // the status page is reloaded
    await settle();
    expect(amounts(server.cart)).toEqual({ A: 1, APP: 1 });
  });

  test('a lost answer does not take the quantities off twice', async () => {
    const tab = await openSignedIn([line('A', 4), line('B', 1)]);
    server.fail = 'lose-response';
    act(() => tab.cart.clearPaidOrder('ORD-1', paid));
    await until(() => expect(tab.cart.syncFailed).toBe(true));
    tab.close();
    server.fail = null;
    const again = openTab();
    await settle();
    expect(amounts(server.cart)).toEqual({ A: 2 });
    expect(again.items()).toEqual({ A: 2 });
  });

  test('works before the account cart has been read', async () => {
    server.cart = [line('A', 3), line('B', 1)];
    signedInBefore();
    const tab = openTab();
    act(() => tab.cart.clearPaidOrder('ORD-1', paid));
    await until(() => expect(amounts(server.cart)).toEqual({ A: 1 }));
    await until(() => expect(tab.items()).toEqual({ A: 1 }));
  });

  test('a guest keeps what was added after paying', async () => {
    server.signedIn = null;
    localStorage.setItem('cart', JSON.stringify([line('A', 2), line('B', 1), line('NEW', 1)]));
    const tab = openTab();
    await until(() => expect(tab.items()).toEqual({ A: 2, B: 1, NEW: 1 }));
    act(() => tab.cart.clearPaidOrder('ORD-1', paid));
    expect(tab.items()).toEqual({ NEW: 1 });
    act(() => tab.cart.addToCart(product('A')));
    act(() => tab.cart.clearPaidOrder('ORD-1', paid));
    expect(tab.items()).toEqual({ NEW: 1, A: 1 });
  });

  test('a payment started before this release empties the cart as before', async () => {
    const tab = await openSignedIn([line('A', 2), line('B', 1)]);
    act(() => tab.cart.clearPaidOrder('ORD-1', null));
    await until(() => expect(server.cart).toEqual([]));
    expect(tab.items()).toEqual({});
  });
});

describe('changing customers', () => {
  // The new session cookie is already set, this browser still shows Anna
  test.each([[[]], [[line('A')]]])('a waiting change does not go into the cart of the customer who has just signed in: %j', async (cart) => {
    const tab = await openSignedIn(cart);
    server.accounts[BOB].cart = cart;
    act(() => tab.cart.addToCart(product('NEW')));
    server.signedIn = BOB;
    await settle(800);
    expect(server.accounts[BOB].cart).toEqual(cart);
    expect(tab.cart.syncFailed).toBe(true);
    await login(tab, BOB);
    await settle();
    expect(server.accounts[BOB].cart).toEqual(cart);
    expect(tab.items()).toEqual(amounts(cart));
  });

  test('the same after a lost answer: the repeated save does not go there either', async () => {
    const tab = await openSignedIn([]);
    server.fail = 'offline';
    act(() => tab.cart.addToCart(product('NEW')));
    await settle(800);
    server.fail = null;
    server.signedIn = BOB;
    await act(async () => { await tab.cart.retrySync(); });
    expect(server.accounts[BOB].cart).toEqual([]);
    expect(amounts(server.accounts[ANNA].cart)).toEqual({});
  });

  test('logout hides the account cart and the next customer does not get it', async () => {
    const tab = await openSignedIn([line('A', 1)]);
    act(() => tab.user.logout());
    expect(tab.items()).toEqual({});
    expect(stored('accountCart')).toBeNull();
    server.accounts[BOB].cart = [line('BOB', 1)];
    await login(tab, BOB);
    await settle();
    expect(tab.items()).toEqual({ BOB: 1 });
    expect(amounts(server.accounts[BOB].cart)).toEqual({ BOB: 1 });
    expect(amounts(server.cart)).toEqual({ A: 1 });
  });

  test('another tab follows a login and a logout', async () => {
    server.signedIn = null;
    const one = openTab(), two = openTab();
    server.cart = [line('A', 1)];
    await login(one);
    await tellOtherTabs('cachedUser');
    await until(() => expect(two.items()).toEqual({ A: 1 }));
    expect(two.user.user.id).toBe(ANNA);
    act(() => one.user.logout());
    await tellOtherTabs('cachedUser');
    await until(() => expect(two.user.user.isGuest).toBe(true));
    expect(two.items()).toEqual({});
    act(() => two.cart.addToCart(product('GUEST')));
    await settle();
    expect(amounts(server.cart)).toEqual({ A: 1 });
  });
});
