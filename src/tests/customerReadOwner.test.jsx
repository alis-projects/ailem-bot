// Orders and reviews read by a page that shows one customer while the
// browser's session belongs to another. Real pages, API client and routes;
// only the database is replaced.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GET as myOrders } from '../../app/api/me/orders/route';
import { GET as myReviews } from '../../app/api/me/reviews/route';
import { GET as eligibility } from '../../app/api/reviews/eligibility/route';
import { GET as orderStatus } from '../../app/api/orders/status/route';
import MyReviewsPage from '../components/pages/MyReviewsPage';
import OrderDetailsPage from '../components/pages/OrderDetailsPage';
import OrderHistoryPage from '../components/pages/OrderHistoryPage';
import PaymentStatusPage from '../components/pages/PaymentStatusPage';
import ReviewSection from '../components/product/ReviewSection';
import { StorefrontCatalogProvider } from '../context/CatalogContext';
import { UserContext } from '../context/UserContext';
import { newStatusToken } from '../lib/orderStatusToken';
import { ANNA, BOB, PRODUCT, bearerOf, browserFetch, cookieOf, resetWorld, world } from './helpers/twoCustomers';

vi.mock('../lib/supabase-server', async () => {
  const { database } = await import('./helpers/twoCustomers');
  return { createServerSupabaseClient: database };
});
vi.mock('../lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../services/storefront', () => ({ storefrontAPI: { getCatalog: async () => ({ products: [], categories: [] }) } }));
vi.mock('../hooks/useBackButton', () => ({ useBackButton: vi.fn() }));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ clearPaidOrder: vi.fn() }) }));

const anna = { id: ANNA, telegramId: '42', name: 'Anna', isGuest: false };
const bob = { id: BOB, telegramId: '43', name: 'Bob', isGuest: false };
const guest = { id: 'guest-1', name: 'Mehmon', isGuest: true };
const proof = newStatusToken();
const orderOf = (id, name, total) => ({
  id: `order-${name}`, order_number: `ORD-${name}`, user_id: id, status: 'approved', total, subtotal: total, delivery_fee: 0, payment_method: 'payme',
  created_at: '2026-12-20T10:00:00Z', courier: "O'zi olib ketish", items: [{ productId: PRODUCT, productName: 'Choyshab', quantity: 1, price: total }],
  delivery_info: { fullName: name, address: `${name} manzili`, phone: '+998900000009' }, status_token_hash: proof.hash
});
const reviewOf = (id, name) => ({ id: `review-${name}`, user_id: id, user_name: name, product_id: PRODUCT, rating: 5, comment: `${name} sharhi`, images: [], approved: false, created_at: '2026-12-20T10:00:00Z' });

let received; // everything the server sent to this browser
beforeEach(() => {
  resetWorld();
  localStorage.clear();
  world.tables.orders = [orderOf(ANNA, 'Anna', 654321), orderOf(BOB, 'Bob', 123456)];
  world.tables.reviews = [reviewOf(ANNA, 'Anna'), reviewOf(BOB, 'Bob')];
  received = '';
  const send = browserFetch({ '/api/me/orders': myOrders, '/api/me/reviews': myReviews, '/api/reviews/eligibility': eligibility, '/api/orders/status': orderStatus });
  vi.stubGlobal('fetch', vi.fn(async (...args) => { const res = await send(...args); received += await res.clone().text(); return res; }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const shop = (user, page) => <UserContext.Provider value={{ user }}><StorefrontCatalogProvider>{page}</StorefrontCatalogProvider></UserContext.Provider>;
async function open(user, page) {
  const view = render(shop(user, page));
  await settle();
  return { show: async (next, nextPage = page) => { view.rerender(shop(next, nextPage)); await settle(); } };
}
const text = () => document.body.textContent;
const pages = [
  ['order history', <OrderHistoryPage key="h" onNavigate={vi.fn()} />],
  ['order details', <OrderDetailsPage key="d" orderId="ORD-Bob" onNavigate={vi.fn()} />],
  ['my reviews', <MyReviewsPage key="r" onNavigate={vi.fn()} />]
];

describe("the page shows Anna, the session is already Bob's", () => {
  beforeEach(() => { world.session = BOB; });

  test.each(pages)("%s: nothing of Bob's is sent or shown, and the page says why", async (_name, page) => {
    await open(anna, page);
    expect(received).not.toMatch(/Bob|123456/);
    expect(text()).not.toMatch(/Bob|123[\s\u00a0]?456/);
    expect(screen.getByText(/Hisob almashgan/)).toBeVisible();
    expect(text()).not.toContain("buyurtmalar yo'q");
    expect(screen.getByRole('button', { name: 'Telegram orqali kirish' })).toBeVisible();
  });

  test('product page: whether Bob may review is not told; she can sign in', async () => {
    world.tables.reviews = [reviewOf(BOB, 'Bob')];
    await open(anna, <ReviewSection product={{ id: PRODUCT, name: 'Choyshab', reviews: [] }} reviews={[]} productId={PRODUCT} onNavigate={vi.fn()} />);
    expect(received).not.toContain('pending');
    expect(document.querySelector('[data-review-state]')?.dataset.reviewState).toBe('login');
  });

  test('payment status: only the number and the status of his order', async () => {
    await open(anna, <PaymentStatusPage orderId="ORD-Bob" onNavigate={vi.fn()} />);
    expect(text()).toContain('ORD-Bob');
    expect(received).not.toMatch(/manzili|123456/);
    expect(text()).not.toContain('123456');
  });
});

describe('the page follows a sign-in in another tab', () => {
  test("the payment status page drops Anna's order", async () => {
    const page = <PaymentStatusPage orderId="ORD-Anna" statusToken={proof.token} ownPayment={{ customerId: ANNA, items: [] }} onNavigate={vi.fn()} />;
    const tab = await open(anna, page);
    expect(text()).toContain('654321');
    received = '';
    world.session = BOB;
    await tab.show(bob);
    expect(text()).toContain('ORD-Anna');
    expect(text()).not.toContain('654321');
    expect(received).not.toContain('654321');
  });

  test("order history shows Bob's orders instead of Anna's", async () => {
    const tab = await open(anna, pages[0][1]);
    expect(text()).toContain('ORD-Anna');
    world.session = BOB;
    await tab.show(bob);
    expect(text()).toContain('ORD-Bob');
    expect(text()).not.toContain('ORD-Anna');
  });
});

describe('own data is unchanged', () => {
  test('orders, details with the address, reviews', async () => {
    const tab = await open(anna, pages[0][1]);
    expect(text()).toContain('ORD-Anna');
    await tab.show(anna, <OrderDetailsPage orderId="ORD-Anna" onNavigate={vi.fn()} />);
    expect(text()).toContain('Anna manzili');
    await tab.show(anna, pages[2][1]);
    await waitFor(() => expect(text()).toContain('Anna sharhi'));
    expect(screen.queryByText(/Hisob almashgan/)).toBeNull();
  });

  test('payment status: the buyer sees the amount; so does a guest with the link', async () => {
    const status = (token) => <PaymentStatusPage orderId="ORD-Anna" statusToken={token} onNavigate={vi.fn()} />;
    await open(anna, status(null));
    expect(text()).toContain('654321');
    cleanup();
    world.session = null;
    await open(guest, status(proof.token));
    expect(text()).toContain('654321');
  });
});

describe('the server', () => {
  const lists = [['/api/me/orders', myOrders], ['/api/me/reviews', myReviews], [`/api/reviews/eligibility?productId=${PRODUCT}`, eligibility]];
  const get = async (path, route, headers) => { const res = await route(new Request('http://localhost' + path, { headers })); return { status: res.status, body: await res.json() }; };
  const status = '/api/orders/status?ref=ORD-Anna';

  test.each(lists)('%s: another customer 409, no customer named 400, own 200', async (path, route) => {
    const cookie = cookieOf(ANNA);
    expect(await get(path, route, { cookie, 'x-ailem-customer': BOB })).toMatchObject({ status: 409, body: { error: 'CUSTOMER_CHANGED' } });
    expect(await get(path, route, { cookie })).toMatchObject({ status: 400, body: { error: 'CUSTOMER_REQUIRED' } });
    expect((await get(path, route, { cookie, 'x-ailem-customer': ANNA })).status).toBe(200);
  });

  test('the whole order goes only to a page that shows its buyer; the token still works', async () => {
    const cookie = cookieOf(ANNA);
    expect((await get(status, orderStatus, { cookie, 'x-ailem-customer': ANNA })).body.access).toBe('owner');
    for (const headers of [{ cookie }, { cookie, 'x-ailem-customer': BOB }]) {
      expect((await get(status, orderStatus, headers)).body).toEqual({ order: { order_number: 'ORD-Anna', status: 'approved' }, access: 'public' });
      expect((await get(status, orderStatus, { ...headers, 'x-order-token': proof.token })).body.access).toBe('token');
    }
  });

  test('the app: its token belongs to one customer, so the header is not needed', async () => {
    const headers = { authorization: bearerOf(ANNA), cookie: cookieOf(BOB) };
    for (const [path, route] of lists) expect((await get(path, route, headers)).status).toBe(200);
    expect((await get('/api/me/orders', myOrders, headers)).body.orders.map(o => o.order_number)).toEqual(['ORD-Anna']);
    expect((await get(status, orderStatus, headers)).body.access).toBe('owner');
  });
});
