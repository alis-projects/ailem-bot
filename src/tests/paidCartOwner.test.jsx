// Return from Payme when another customer has signed in in this browser: only
// the cart of the customer who paid may change. Real status page, global
// effects and cart; the server answers are replaced.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ order: null, params: new URLSearchParams(), router: { push: vi.fn() }, navigate: vi.fn() }));
vi.mock('../services/api', () => ({
  ordersAPI: { getSelfByRef: vi.fn(async () => m.order) },
  usersAPI: { getSelf: vi.fn(async () => { throw new Error('offline'); }) },
  checkoutAPI: { quote: async () => ({ total: 1 }) },
  buildCheckoutRequest: () => ({ account: 'user', items: [] }),
  checkoutCustomer: (user) => (user && !user.isGuest && user.telegramId ? user.id : null)
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => m.params, useRouter: () => m.router }));
vi.mock('../hooks/useAppNavigate', () => ({ useAppNavigate: () => m.navigate }));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ success: vi.fn() }) }));

import PaymentRoute from '../../app/(shop)/payment/page';
import PaymentStatusRoute from '../../app/(shop)/payment/status/page';
import GlobalEffects from '../components/GlobalEffects';
import { CartProvider } from '../context/CartContext';
import { UserContext } from '../context/UserContext';
import { readCart } from '../utils/cartStore';

const REF = 'ORD-1-2';
const anna = { id: 'anna', telegramId: '42', isGuest: false };
const bob = { id: 'bob', telegramId: '43', isGuest: false };
const guest = { id: 'guest-1', isGuest: true };
const paid = [{ productId: 'A', variantId: null, color: null, size: null, quantity: 1 }];
const lines = [{ id: 'A', name: 'A', price: 1, quantity: 1 }, { id: 'B', name: 'B', price: 1, quantity: 1 }];
const idOf = (user) => (user.isGuest ? null : user.id);
const cartOf = (user) => readCart(idOf(user)).map(l => l.id);

const store = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const pendingOf = (user, more) => ({ orderId: REF, paymentMethod: 'payme', items: paid, timestamp: Date.now(), ...(user && { customerId: idOf(user) }), ...more });
const savedPending = () => JSON.parse(localStorage.getItem('pendingPayment'));

// The browser shows `user`, whose cart holds the paid line and another one
function signIn(user) {
  localStorage.removeItem('cachedUser');
  localStorage.removeItem('accountCart');
  store('guestCart', user.isGuest ? lines : []);
  if (user.isGuest) return;
  store('cachedUser', user);
  store('accountCart', { customerId: user.id, version: null, items: lines, touched: [], sent: null, ops: [], leftOut: [], rev: 0 });
}
const shop = (user) => (
  <UserContext.Provider value={{ user }}>
    <CartProvider><GlobalEffects />{m.params.get('order') && <PaymentStatusRoute />}</CartProvider>
  </UserContext.Provider>
);
const returnFromPayme = () => { m.params = new URLSearchParams(`order=${REF}&method=payme`); };
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });
async function open(user) {
  signIn(user);
  const page = render(shop(user));
  await settle();
  return { ...page, show: async (next) => { signIn(next); page.rerender(shop(next)); await settle(); } };
}
const success = () => screen.findByRole('heading', { name: 'Muvaffaqiyatli' });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.params = new URLSearchParams();
  m.order = { orderNumber: REF, status: 'approved', access: 'token', total: 1 };
  m.router.push.mockClear();
  m.navigate.mockClear();
  window.history.replaceState(null, '', '/payment/status');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('return from Payme', () => {
  test.each([['Anna', anna], ['a guest', guest]])('%s paid and is back: the paid line goes, once', async (_name, user) => {
    store('pendingPayment', pendingOf(user));
    returnFromPayme();
    const page = await open(user);
    await success();
    expect(cartOf(user)).toEqual(['B']);

    page.unmount();                    // the return link is opened again
    render(shop(user));
    await success();
    expect(cartOf(user)).toEqual(['B']);
  });

  test.each([
    ['Anna paid, Bob is signed in', anna, bob],
    ['Anna paid and signed out', anna, guest],
    ['a guest paid, Bob is signed in', guest, bob]
  ])('%s: the cart on the page stays', async (_name, payer, shown) => {
    store('pendingPayment', pendingOf(payer));
    returnFromPayme();
    await open(shown);
    await success();
    expect(cartOf(shown)).toEqual(['A', 'B']);
  });

  test("Anna signs in again after Bob: her own paid line goes", async () => {
    store('pendingPayment', pendingOf(anna));
    returnFromPayme();
    const page = await open(bob);
    await success();
    await page.show(anna);
    await waitFor(() => expect(cartOf(anna)).toEqual(['B']));
  });

  test('not paid yet or rejected: nothing goes', async () => {
    for (const status of ['pending', 'rejected']) {
      m.order = { ...m.order, status };
      store('pendingPayment', pendingOf(anna));
      returnFromPayme();
      const page = await open(anna);
      expect(cartOf(anna)).toEqual(['A', 'B']);
      page.unmount();
    }
  });
});

// Children come before GlobalEffects, as in Providers.jsx
test.each([['/payment', <PaymentRoute key="p" />], ['/', null]])('paid, the site is reloaded at %s: she is taken to the order once and only the paid line goes', async (path, opened) => {
  signIn(anna);
  store('checkoutData', { customerId: anna.id, attemptKey: 'key', quotedTotal: 1 });
  store('pendingPayment', pendingOf(anna));
  window.history.replaceState(null, '', path);
  const at = (route) => <UserContext.Provider value={{ user: anna }}><CartProvider>{route}<GlobalEffects /></CartProvider></UserContext.Provider>;
  const page = render(at(opened));
  await settle();
  expect(m.router.push.mock.calls).toEqual([[`/payment/status?order=${REF}&method=payme`]]);
  expect(m.navigate).not.toHaveBeenCalled();

  returnFromPayme();
  window.history.replaceState(null, '', `/payment/status?${m.params}`);
  page.rerender(at(<PaymentStatusRoute />));
  await success();
  await settle();
  expect(cartOf(anna)).toEqual(['B']);
  expect(savedPending()).toBeNull();
});

describe('a payment started before this release does not say whose it is', () => {
  // nor, on the site as released, what was ordered
  const old = pendingOf(null, { items: undefined });

  test('the server says the order is the shown customer\'s: its lines go, others stay', async () => {
    m.order = { ...m.order, access: 'owner', userId: 'anna', items: paid };
    store('pendingPayment', old);
    returnFromPayme();
    await open(anna);
    await success();
    expect(cartOf(anna)).toEqual(['B']);
  });

  test.each([
    ['somebody else is signed in', bob, { access: 'token' }],
    ["the session is Anna's, the page shows Bob", bob, { access: 'owner', userId: 'anna', items: paid }],
    ['a guest', guest, { access: 'token' }]
  ])('%s: the cart stays', async (_name, shown, answer) => {
    m.order = { ...m.order, ...answer };
    store('pendingPayment', old);
    returnFromPayme();
    await open(shown);
    await success();
    expect(cartOf(shown)).toEqual(['A', 'B']);
  });
});

describe('the site is opened without the return link', () => {
  test('Bob is not taken to the order Anna is paying for; she is, when she signs in again', async () => {
    store('pendingPayment', pendingOf(anna));
    const page = await open(bob);
    expect(m.router.push).not.toHaveBeenCalled();
    expect(savedPending()).toMatchObject({ orderId: REF });
    await page.show(anna);
    expect(m.router.push).toHaveBeenCalledExactlyOnceWith(`/payment/status?order=${REF}&method=payme`);
    returnFromPayme();                 // where the router takes her
    await page.show(anna);
    expect(cartOf(anna)).toEqual(['B']);
    expect(savedPending()).toBeNull();
  });

  test('after an hour the record is removed whoever is signed in', async () => {
    store('pendingPayment', pendingOf(anna, { timestamp: Date.now() - 61 * 60 * 1000 }));
    await open(bob);
    expect(m.router.push).not.toHaveBeenCalled();
    expect(savedPending()).toBeNull();
  });
});
