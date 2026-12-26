// Checkout when the browser's session already belongs to another customer.
// Real pages, API client and routes; only the database is replaced.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { POST as orders } from '../../app/api/orders/route';
import { POST as cartQuote } from '../../app/api/cart/quote/route';
import PaymentPage from '../components/pages/PaymentPage';
import CheckoutPage from '../components/pages/CheckoutPage';
import WriteReviewPage from '../components/pages/WriteReviewPage';
import { CatalogContext } from '../context/CatalogContext';
import { PickupPointsContext } from '../context/PickupPointsContext';
import { ToastProvider } from '../context/ToastContext';
import { UserContext } from '../context/UserContext';
import { buildCheckoutRequest, checkoutAPI } from '../services/api';
import { ANNA, BOB, PRODUCT, bearerOf, bonusOf, browserFetch, cookieOf, placedOrders, resetWorld, world } from './helpers/twoCustomers';

const m = vi.hoisted(() => ({ payme: vi.fn(() => '#pay') }));
vi.mock('../lib/supabase-server', async () => {
  const { database } = await import('./helpers/twoCustomers');
  return { createServerSupabaseClient: database };
});
vi.mock('../lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../services/payme', () => ({ generatePaymeLink: m.payme }));
vi.mock('../hooks/useBackButton', () => ({ useBackButton: vi.fn() }));
const cart = [{ id: PRODUCT, name: 'Choyshab', price: 1, quantity: 2 }];
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ cartItems: cart }) }));

const anna = { id: ANNA, telegramId: '42', name: 'Anna', phone: '+998900000001', isGuest: false };
const bob = { id: BOB, telegramId: '43', name: 'Bob', phone: '+998900000002', isGuest: false };
const guest = { id: 'guest-1', name: 'Mehmon', isGuest: true };
const KEY = '00000000-0000-4000-8000-0000000000ff';
const PICKUP = "O'zi olib ketish";
const delivery = { courier: PICKUP, fullName: 'Anna', phone: '+998 90 000 00 01', useBonusPoints: true };
// what the checkout page hands over to the payment page
const checkoutOf = (user, more) => ({ ...delivery, customerId: user.isGuest ? null : user.id, attemptKey: KEY, quotedTotal: 185000, ...more });
const requestOf = (user) => buildCheckoutRequest(user, cart, delivery);

beforeEach(() => {
  resetWorld();
  localStorage.clear();
  m.payme.mockClear();
  vi.stubGlobal('fetch', vi.fn(browserFetch({ '/api/orders': orders, '/api/cart/quote': cartQuote })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const paymentPage = (user, checkoutData, onNavigate) => (
  <UserContext.Provider value={{ user }}><PaymentPage checkoutData={checkoutData} onNavigate={onNavigate} /></UserContext.Provider>
);
function openPayment(user, checkoutData = checkoutOf(user)) {
  const onNavigate = vi.fn();
  const page = render(paymentPage(user, checkoutData, onNavigate), { wrapper: ToastProvider });
  return { onNavigate, ...page, show: (next) => page.rerender(paymentPage(next, checkoutData, onNavigate)) };
}
const payButton = () => screen.findByRole('button', { name: /payme/i });
const readyToPay = async () => { const pay = await payButton(); await waitFor(() => expect(pay).toBeEnabled()); return pay; };
const nothingHappened = () => {
  expect(placedOrders()).toEqual([]);
  expect([bonusOf(ANNA), bonusOf(BOB)]).toEqual([15000, 15000]);
  expect(m.payme).not.toHaveBeenCalled();
};
// the order is stored, its answer never arrives
const loseNextOrderAnswer = () => {
  const real = fetch.getMockImplementation();
  let lost = false;
  fetch.mockImplementation(async (url, init) => {
    const res = await real(url, init);
    if (!lost && JSON.parse(init.body).mode === 'create') { lost = true; throw new TypeError('connection closed'); }
    return res;
  });
};

describe("a page that still shows Anna while the session is already Bob's", () => {
  test('paying: no order in his name, his bonus stays', async () => {
    const { onNavigate } = openPayment(anna);
    const pay = await readyToPay();
    world.session = BOB;
    await act(async () => { fireEvent.click(pay); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Hisob almashgan');
    nothingHappened();
    fireEvent.click(screen.getByRole('button', { name: 'Telegram orqali kirish' }));
    expect(onNavigate).toHaveBeenCalledWith('login');
  });

  test('amounts: his bonus balance is not shown as hers', async () => {
    world.session = BOB;
    await expect(checkoutAPI.quote(requestOf(anna))).rejects.toMatchObject({ code: 'CUSTOMER_CHANGED', status: 409 });
    await expect(checkoutAPI.cartQuote(requestOf(anna))).rejects.toMatchObject({ code: 'CUSTOMER_CHANGED', status: 409 });
  });

  test('repeating after a lost answer: her order is found once she is back, never a second one in his name', async () => {
    loseNextOrderAnswer();
    openPayment(anna);
    fireEvent.click(await readyToPay());
    const retry = await screen.findByRole('button', { name: 'Qayta urinish' });
    expect(placedOrders()).toHaveLength(1);

    world.session = BOB;
    await waitFor(() => expect(retry).toBeEnabled());
    await act(async () => { fireEvent.click(retry); });
    expect(await screen.findByText(/Hisob almashgan/)).toBeInTheDocument();
    expect(m.payme).not.toHaveBeenCalled();
    cleanup();

    world.session = ANNA;
    openPayment(anna);
    const again = await screen.findByRole('button', { name: 'Qayta urinish' });
    await waitFor(() => expect(again).toBeEnabled());
    await act(async () => { fireEvent.click(again); });
    await waitFor(() => expect(m.payme).toHaveBeenCalledTimes(1));
    expect(placedOrders().map(o => [o.user_id, o.total])).toEqual([[ANNA, 185000]]);
    expect([bonusOf(ANNA), bonusOf(BOB)]).toEqual([0, 15000]);
  });
});

describe('the page itself changes to Bob (sign-in in another tab)', () => {
  test("payment: Anna's address, amount and bonus choice are not used for him", async () => {
    const { show, onNavigate } = openPayment(anna);
    await readyToPay();
    world.session = BOB;
    await act(async () => { show(bob); });
    expect(screen.queryByRole('button', { name: /payme/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Savatga qaytish' }));
    expect(onNavigate).toHaveBeenCalledWith('cart');
    nothingHappened();
  });

  test('her unfinished attempt is not offered to him and is kept for her', async () => {
    loseNextOrderAnswer();
    const { show } = openPayment(anna);
    fireEvent.click(await readyToPay());
    await screen.findByRole('button', { name: 'Qayta urinish' });
    world.session = BOB;
    await act(async () => { show(bob); });
    expect(screen.queryByRole('button', { name: 'Qayta urinish' })).toBeNull();
    world.session = ANNA;
    await act(async () => { show(anna); });
    expect(screen.getByRole('button', { name: 'Qayta urinish' })).toBeInTheDocument();
  });

  test('a guest checkout is not turned into an order of the customer who signed in', async () => {
    openPayment(bob, checkoutOf(guest));
    expect(screen.queryByRole('button', { name: /payme/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Savatga qaytish' })).toBeInTheDocument();
  });

  test('review form: her text is gone', () => {
    const form = (user) => (
      <UserContext.Provider value={{ user }}><CatalogContext.Provider value={{ addReview: vi.fn() }}>
        <WriteReviewPage onNavigate={vi.fn()} pageData={{ productId: PRODUCT }} />
      </CatalogContext.Provider></UserContext.Provider>
    );
    const { rerender } = render(form(anna), { wrapper: ToastProvider });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Juda yaxshi mahsulot' } });
    rerender(form(bob));
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  test('checkout form: her name and phone are gone', () => {
    const points = { getCourierServices: () => [], getStatesByCourier: () => [], getCitiesByCourierAndState: () => [], getPickupPointsByCourierStateCity: () => [] };
    const checkout = (user) => (
      <UserContext.Provider value={{ user }}><PickupPointsContext.Provider value={points}><CheckoutPage onNavigate={vi.fn()} /></PickupPointsContext.Provider></UserContext.Provider>
    );
    const { rerender } = render(checkout(anna), { wrapper: ToastProvider });
    fireEvent.change(screen.getByDisplayValue('Anna'), { target: { value: 'Anna Karimova' } });
    rerender(checkout({ ...anna, bonusPoints: 7 }));   // her own profile was refreshed: nothing typed is lost
    expect(screen.getByDisplayValue('Anna Karimova')).toBeInTheDocument();
    rerender(checkout(bob));
    expect(screen.queryByDisplayValue('Anna Karimova')).toBeNull();
    expect(screen.getByDisplayValue('Bob')).toBeInTheDocument();
    expect(screen.getByDisplayValue('+998 90 000 00 02')).toBeInTheDocument();
  });
});

describe('what keeps working', () => {
  test("the customer's own order with bonus points", async () => {
    openPayment(anna);
    fireEvent.click(await readyToPay());
    await waitFor(() => expect(m.payme).toHaveBeenCalledWith(expect.objectContaining({ amount: 185000 })));
    expect(placedOrders().map(o => [o.user_id, o.bonus_points_used])).toEqual([[ANNA, 15000]]);
    expect([bonusOf(ANNA), bonusOf(BOB)]).toEqual([0, 15000]);
  });

  test.each([['nobody is signed in', null], ['somebody else has signed in meanwhile', BOB]])('a guest order when %s stays a guest order', async (_, session) => {
    world.session = session;
    openPayment(guest, checkoutOf(guest, { useBonusPoints: false, quotedTotal: 200000 }));
    fireEvent.click(await readyToPay());
    await waitFor(() => expect(m.payme).toHaveBeenCalledTimes(1));
    expect(placedOrders()).toHaveLength(1);
    expect(placedOrders()[0].user_id).toMatch(/^guest-/);
    expect(bonusOf(BOB)).toBe(15000);
  });

  test('a session that ended still asks to sign in', async () => {
    world.session = null;
    await expect(checkoutAPI.quote(requestOf(anna))).rejects.toMatchObject({ code: 'SESSION_REQUIRED', status: 401 });
  });
});

describe('the server', () => {
  const send = async (route, body, headers) => {
    const res = await route(new Request('http://localhost/api', { method: 'POST', headers, body: JSON.stringify(body) }));
    return { status: res.status, ...(await res.json()) };
  };
  const { customerId: _shownCustomer, ...body } = requestOf(anna);
  const create = { ...body, mode: 'create', expectedTotal: 185000 };

  test('refuses a page opened before this release, which does not say who it shows', async () => {
    const cookie = cookieOf(ANNA);
    expect(await send(orders, create, { cookie })).toMatchObject({ status: 400, error: 'CUSTOMER_REQUIRED', message: 'Sahifani yangilang' });
    expect(await send(orders, { ...body, mode: 'quote' }, { cookie })).toMatchObject({ status: 400, error: 'CUSTOMER_REQUIRED' });
    expect(await send(cartQuote, body, { cookie })).toMatchObject({ status: 400, error: 'CUSTOMER_REQUIRED' });
    nothingHappened();
  });

  test('the app: its token belongs to one customer, so the header is not needed', async () => {
    const app = { authorization: bearerOf(ANNA), cookie: cookieOf(BOB) };
    expect((await send(cartQuote, body, app)).quote.total).toBe(185000);
    expect((await send(orders, create, { ...app, 'idempotency-key': KEY })).status).toBe(201);
    expect((await send(orders, create, { ...app, 'idempotency-key': KEY })).status).toBe(200);
    expect(placedOrders().map(o => o.user_id)).toEqual([ANNA]);
    expect(bonusOf(BOB)).toBe(15000);
  });

  test('the customer travels in a header: the body is the same as before, for a server rolled back', async () => {
    await checkoutAPI.quote(requestOf(anna));
    const [, init] = fetch.mock.calls[0];
    expect(new Headers(init.headers).get('x-ailem-customer')).toBe(ANNA);
    expect(init.body).not.toContain(ANNA);
  });
});
