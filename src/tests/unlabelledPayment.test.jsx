// A payment started before the release that keeps its customer: pendingPayment
// has the key of the order, but does not say whose it is. Real status page,
// global effects, API client and route; only the database is replaced.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GET as orderStatus } from '../../app/api/orders/status/route';
import { newStatusToken } from '../lib/orderStatusToken';
import { ANNA, BOB, PRODUCT, browserFetch, resetWorld, world } from './helpers/twoCustomers';

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), router: { push: vi.fn() } }));
const cart = vi.hoisted(() => ({ clearPaidOrder: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => nav.params, useRouter: () => nav.router }));
vi.mock('../hooks/useAppNavigate', () => ({ useAppNavigate: () => vi.fn() }));
vi.mock('../hooks/useCart', () => ({ useCart: () => cart }));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ success: vi.fn() }) }));
vi.mock('../lib/supabase-server', async () => {
  const { database } = await import('./helpers/twoCustomers');
  return { createServerSupabaseClient: database };
});
vi.mock('../lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));

import PaymentStatusRoute from '../../app/(shop)/payment/status/page';
import GlobalEffects from '../components/GlobalEffects';
import { UserContext } from '../context/UserContext';

const REF = 'ORD-Anna';
const STATUS = `/payment/status?order=${REF}&method=payme`;
const anna = { id: ANNA, telegramId: '42', name: 'Anna', isGuest: false };
const bob = { id: BOB, telegramId: '43', name: 'Bob', isGuest: false };
const guest = { id: 'guest-1', name: 'Mehmon', isGuest: true };
const proof = newStatusToken();
const items = [{ productId: PRODUCT, productName: 'Choyshab', quantity: 1, price: 654321 }];
const savedPending = () => JSON.parse(localStorage.getItem('pendingPayment'));
const pending = (more) => localStorage.setItem('pendingPayment', JSON.stringify({ orderId: REF, paymentMethod: 'payme', statusToken: proof.token, timestamp: Date.now(), ...more }));

let received, page;
beforeEach(() => {
  resetWorld();
  localStorage.clear();
  sessionStorage.clear();
  world.tables.orders = [{
    id: 'order-Anna', order_number: REF, user_id: ANNA, status: 'approved', total: 654321, subtotal: 654321, delivery_fee: 0,
    payment_method: 'payme', created_at: '2026-12-20T10:00:00Z', items, delivery_info: { address: 'Anna manzili' }, status_token_hash: proof.hash
  }];
  received = '';
  page = null;
  const send = browserFetch({ '/api/orders/status': orderStatus });
  vi.stubGlobal('fetch', vi.fn(async (...args) => { const res = await send(...args); received += await res.clone().text(); return res; }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  cart.clearPaidOrder.mockClear();
  nav.router.push.mockReset().mockImplementation(go);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function go(url) {
  window.history.replaceState(null, '', url);
  nav.params = new URL(url, 'http://localhost').searchParams;
}
const site = (user) => (
  <UserContext.Provider value={{ user }}>
    <GlobalEffects />{window.location.pathname === '/payment/status' && <PaymentStatusRoute />}
  </UserContext.Provider>
);
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
// The session cookie belongs to the customer shown, unless said otherwise
async function show(user, session = user.isGuest ? null : user.id) {
  world.session = session;
  if (page) page.rerender(site(user)); else page = render(site(user));
  await settle();
  page.rerender(site(user));   // after a possible router.push
  await settle();
}
const load = async (url, user, session) => { page?.unmount(); page = null; go(url); await show(user, session); };
const text = () => document.body.textContent;
const nothingOfTheOrder = () => { expect(received).not.toMatch(/654321|Choyshab|manzili/); expect(text()).not.toContain('654321'); };

describe('the site is opened without the return link', () => {
  test.each([
    ['Bob', bob, BOB],
    ['a guest', guest, null],
    ["a page that shows Bob while the session is still Anna's", bob, ANNA],
    ["a page that shows Anna while the session is already Bob's", anna, BOB]
  ])('%s stays on the page; nothing of the order is sent', async (_name, user, session) => {
    pending();
    await load('/', user, session);
    expect(nav.router.push).not.toHaveBeenCalled();
    nothingOfTheOrder();
    expect(savedPending()).toMatchObject({ orderId: REF });   // waits for its buyer
  });

  test('Anna is taken to her order once the server names her; her paid lines leave the cart', async () => {
    pending();
    await load('/', bob);
    await show(anna);
    expect(nav.router.push).toHaveBeenCalledExactlyOnceWith(STATUS);
    expect(text()).toContain('654321');
    expect(cart.clearPaidOrder).toHaveBeenCalledWith(REF, expect.arrayContaining([expect.objectContaining({ productId: PRODUCT })]));
    expect(savedPending()).toBeNull();
  });

  test('the server cannot be asked: nobody is taken anywhere, the record stays', async () => {
    pending();
    fetch.mockRejectedValue(new Error('offline'));
    await load('/', anna);
    expect(nav.router.push).not.toHaveBeenCalled();
    expect(savedPending()).toMatchObject({ orderId: REF });
  });

  test('a newer payment started while the server was asked is not lost', async () => {
    pending();
    const answer = fetch.getMockImplementation();
    fetch.mockImplementation(async (...args) => { pending({ orderId: 'ORD-new', customerId: ANNA }); return answer(...args); });
    await load('/', anna);
    expect(nav.router.push).not.toHaveBeenCalled();
    expect(savedPending()).toMatchObject({ orderId: 'ORD-new' });
  });
});

describe('the status page without the key in its address', () => {
  test.each([['Bob', bob], ['a guest', guest]])('%s: the saved key is not used', async (_name, user) => {
    pending();
    await load(STATUS, user);
    expect(text()).toContain(REF);
    nothingOfTheOrder();
    await load(STATUS, user);                  // the page is reloaded
    nothingOfTheOrder();
  });

  test('a key this tab kept before the release is not used either', async () => {
    sessionStorage.setItem(`orderStatusToken:${REF}`, proof.token);
    await load(STATUS, bob);
    nothingOfTheOrder();
  });
});

describe('the return link with the key', () => {
  test.each([['the same browser', true], ['another browser', false]])('a guest in %s sees the amount, also after a reload', async (_name, same) => {
    if (same) pending();
    await load(`${STATUS}#t=${proof.token}`, guest);
    expect(text()).toContain('654321');
    expect(window.location.hash).toBe('');
    await load(STATUS, guest);
    expect(text()).toContain('654321');
    expect(received).not.toContain('manzili');
  });

  test('opened by Anna: Bob, who signs in later, does not get the amount from this tab', async () => {
    pending();
    await load(`${STATUS}#t=${proof.token}`, anna);
    expect(text()).toContain('654321');
    received = '';
    await show(bob);
    nothingOfTheOrder();
    await load(STATUS, bob);
    nothingOfTheOrder();
  });
});
