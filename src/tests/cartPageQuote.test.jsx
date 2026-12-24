// CartPage amounts come from POST /api/cart/quote (PR C): first request at
// once, a burst of changes waits for quiet, only the answer to the latest
// request counts, «Hisoblanmoqda…» and no checkout while it is pending.
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { cartQuoteAnswer } from './helpers/fakeCartQuote';

const m = vi.hoisted(() => ({ cart: [], sync: {} }));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ cartItems: m.cart, updateQuantity: vi.fn(), removeFromCart: vi.fn(), ...m.sync }) }));
vi.mock('../hooks/useProducts', () => ({ useProducts: () => ({ featuredProducts: [] }) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));

import CartPage from '../components/pages/CartPage';
import { CatalogContext } from '../context/CatalogContext';
import { UserContext } from '../context/UserContext';
import { CartContext } from '../context/CartContext';
import { formatPrice } from '../utils/helpers';

const P = '00000000-0000-4000-8000-0000000000c1';
// the browser's catalog is stale (120 000); the server prices 100 000, 5+ = 90 000
const CLIENT_CATALOG = [{ id: P, name: 'Choyshab', price: 120000, stock: 3, visible: true, variants: [], volume_pricing: null }];
const SERVER_CATALOG = [{ id: P, name: 'Choyshab', price: 100000, stock: 3, visible: true, variants: [], volume_pricing: [{ min_qty: 5, max_qty: null, price: 90000 }] }];
const line = (quantity) => ({ cartItemId: 'c1', id: P, name: 'Choyshab', price: 120000, quantity, image: '', selectedColor: null, selectedSize: null });

const reply = (quote) => ({ ok: true, status: 200, json: async () => ({ quote }) });
const answerFor = (init) => cartQuoteAnswer(JSON.parse(init.body), SERVER_CATALOG);
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

const page = () => (
  <CatalogContext.Provider value={{ products: CLIENT_CATALOG }}>
    <UserContext.Provider value={{ user: null, toggleFavorite: vi.fn(), isFavorite: () => false }}>
      <CartContext.Provider value={{ addToCart: vi.fn() }}><CartPage onNavigate={vi.fn()} /></CartContext.Provider>
    </UserContext.Provider>
  </CatalogContext.Provider>
);
const subtotal = () => screen.getAllByTestId('cart-subtotal')[0];
const checkoutButtons = () => screen.getAllByRole('button').filter(b => /Hisoblanmoqda|rasmiylashtirish|checkout|buyurtma/i.test(b.textContent));
const sentQuantities = (fetchMock) => fetchMock.mock.calls.map(c => JSON.parse(c[1].body).items[0].quantity);

let fetchMock;
beforeEach(() => { fetchMock = vi.fn(); global.fetch = fetchMock; m.sync = {}; });

describe('CartPage: server amounts', () => {
  test('the first request goes out at once; «Hisoblanmoqda…» and no checkout until it is answered', async () => {
    const d = deferred();
    fetchMock.mockImplementationOnce((url, init) => { d.init = init; return d.promise; });
    m.cart = [line(2)];
    render(page());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/cart/quote');
    // goods only, no session needed: ids and quantities, no prices
    expect(sent).toEqual({ account: 'guest', items: [{ productId: P, color: null, size: null, quantity: 2 }] });
    expect(subtotal()).toHaveTextContent('Hisoblanmoqda…');
    expect(screen.getByTestId('line-total')).toHaveTextContent('Hisoblanmoqda…');
    for (const b of checkoutButtons()) expect(b).toBeDisabled();

    await act(async () => { d.resolve(reply(answerFor(d.init))); });
    // the server price (100 000), not the stale browser catalog (120 000)
    expect(subtotal()).toHaveTextContent(formatPrice(200000));
    expect(screen.getByTestId('line-unit-price')).toHaveTextContent(formatPrice(100000));
    expect(screen.getByRole('note')).toHaveTextContent(`savatga ${formatPrice(120000)} da`);
    for (const b of checkoutButtons()) expect(b).toBeEnabled();
  });

  test('a burst of quantity changes: one more request after the burst, for the last quantity', async () => {
    fetchMock.mockImplementation(async (url, init) => reply(answerFor(init)));
    m.cart = [line(1)];
    const view = render(page());
    await waitFor(() => expect(subtotal()).toHaveTextContent(formatPrice(100000)));
    for (const q of [2, 3, 2]) { m.cart = [line(q)]; view.rerender(page()); }
    expect(subtotal()).toHaveTextContent('Hisoblanmoqda…');
    for (const b of checkoutButtons()) expect(b).toBeDisabled();
    await waitFor(() => expect(subtotal()).toHaveTextContent(formatPrice(200000)));
    expect(sentQuantities(fetchMock)).toEqual([1, 2]);
  });

  test('an answer to an older request is ignored', async () => {
    const first = deferred();
    fetchMock
      .mockImplementationOnce((url, init) => { first.init = init; return first.promise; })
      .mockImplementation(async (url, init) => reply(answerFor(init)));
    m.cart = [line(1)];
    const view = render(page());
    m.cart = [line(2)];
    view.rerender(page());
    await waitFor(() => expect(subtotal()).toHaveTextContent(formatPrice(200000)));
    await act(async () => { first.resolve(reply(answerFor(first.init))); });
    expect(subtotal()).toHaveTextContent(formatPrice(200000));
    for (const b of checkoutButtons()) expect(b).toBeEnabled();
  });

  test('more than in stock: the server reason is shown on the line and checkout is blocked', async () => {
    fetchMock.mockImplementation(async (url, init) => reply(answerFor(init)));
    m.cart = [line(4)];   // server stock 3
    render(page());
    const problem = await screen.findByText(/Omborda faqat 3 dona qoldi/);
    expect(problem.closest('[data-line-problem]')).not.toBeNull();
    for (const b of checkoutButtons()) expect(b).toBeDisabled();
  });

  test('a quote error: shown with a retry, checkout blocked; the retry asks again', async () => {
    fetchMock
      .mockImplementationOnce(async () => ({ ok: false, status: 500, json: async () => ({ error: 'SERVER_ERROR', message: 'Server xatosi' }) }))
      .mockImplementation(async (url, init) => reply(answerFor(init)));
    m.cart = [line(1)];
    render(page());
    expect(await screen.findByText(/Summani hisoblab bo'lmadi: Server xatosi/)).toBeTruthy();
    expect(subtotal()).toHaveTextContent('—');
    for (const b of checkoutButtons()) expect(b).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Qayta urinish' }));
    await waitFor(() => expect(subtotal()).toHaveTextContent(formatPrice(100000)));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const b of checkoutButtons()) expect(b).toBeEnabled();
  });

  test('shows regular unit price and line total where a bulk tier used to apply', async () => {
    fetchMock.mockImplementation(async (url, init) => reply(answerFor(init)));
    m.cart = [line(5)];
    // server stock is 3; give it enough for this case
    SERVER_CATALOG[0].stock = 10;
    try {
      render(page());
      await waitFor(() => expect(screen.getByTestId('line-total')).toHaveTextContent(formatPrice(500000)));
      expect(screen.getByTestId('line-unit-price')).toHaveTextContent(formatPrice(100000));
      expect(screen.queryByText('Tejadingiz:')).toBeNull();
      expect(subtotal()).toHaveTextContent(formatPrice(500000));
    } finally {
      SERVER_CATALOG[0].stock = 3;
    }
  });

  const pageWith = (catalog) => (
    <CatalogContext.Provider value={{ products: catalog }}>
      <UserContext.Provider value={{ user: null, toggleFavorite: vi.fn(), isFavorite: () => false }}>
        <CartContext.Provider value={{ addToCart: vi.fn() }}><CartPage onNavigate={vi.fn()} /></CartContext.Provider>
      </UserContext.Provider>
    </CatalogContext.Provider>
  );
  const OTHER = { id: '00000000-0000-4000-8000-0000000000c9', name: 'Boshqa', price: 1000, stock: 5, visible: true, variants: [] };

  test('a product on sale again: the stale catalog hides it, the server says ok — shown, priced, checkout allowed', async () => {
    fetchMock.mockImplementation(async (url, init) => reply(answerFor(init)));
    m.cart = [line(2)];
    render(pageWith([OTHER]));            // stale browser catalog: P not in it
    await waitFor(() => expect(subtotal()).toHaveTextContent(formatPrice(200000)));
    expect(screen.queryByText("Sotuvda yo'q mahsulotlar")).toBeNull();
    expect(screen.queryByRole('button', { name: 'Olib tashlash' })).toBeNull();
    expect(screen.getByTestId('line-total')).toHaveTextContent(formatPrice(200000));
    for (const b of checkoutButtons()) expect(b).toBeEnabled();
  });

  test('a product hidden meanwhile: the stale catalog shows it, the server says unavailable — listed for removal, checkout blocked', async () => {
    fetchMock.mockImplementation(async (url, init) => reply(cartQuoteAnswer(JSON.parse(init.body), [])));
    m.cart = [line(1)];
    render(page());                       // browser catalog still has P
    const block = (await screen.findByText("Sotuvda yo'q mahsulotlar")).closest('[role="alert"]');
    expect(block).toHaveTextContent('Choyshab');
    expect(screen.getByRole('button', { name: 'Olib tashlash' })).toBeTruthy();
    for (const b of checkoutButtons()) expect(b).toBeDisabled();
  });

  test('the catalog hides every line and the first quote fails: error with a retry; the retry brings the line back', async () => {
    fetchMock
      .mockImplementationOnce(async () => ({ ok: false, status: 500, json: async () => ({ error: 'SERVER_ERROR', message: 'Server xatosi' }) }))
      .mockImplementation(async (url, init) => reply(answerFor(init)));
    m.cart = [line(2)];
    render(pageWith([OTHER]));            // stale browser catalog: P not in it
    expect(await screen.findByText(/Summani hisoblab bo'lmadi: Server xatosi/)).toBeTruthy();
    expect(screen.queryByText("Savatda hech narsa yo'q")).toBeNull();   // not «the cart is empty»
    fireEvent.click(screen.getByRole('button', { name: 'Qayta urinish' }));
    await waitFor(() => expect(subtotal()).toHaveTextContent(formatPrice(200000)));
    expect(screen.queryByText("Sotuvda yo'q mahsulotlar")).toBeNull();
    expect(screen.getByTestId('line-total')).toHaveTextContent(formatPrice(200000));
    for (const b of checkoutButtons()) expect(b).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('CartPage: exchange with the account cart', () => {
  beforeEach(() => { fetchMock.mockImplementation(async (url, init) => reply(answerFor(init))); });

  test.each([[[]], [[line(2)]]])('an unsaved change is shown with a retry, also for an empty cart', async (cart) => {
    m.cart = cart;
    m.sync = { syncFailed: true, retrySync: vi.fn() };
    await act(async () => { render(page()); });
    fireEvent.click(within(screen.getByText(/hisobingizga saqlanmadi/).closest('[role=alert]')).getByRole('button'));
    expect(m.sync.retrySync).toHaveBeenCalledTimes(1);
  });

  test('says how many guest lines did not fit', async () => {
    m.cart = [line(2)];
    m.sync = { leftOutLines: 3 };
    await act(async () => { render(page()); });
    expect(screen.getByText(/50 tagacha.*3 ta/)).toBeVisible();
  });
});
