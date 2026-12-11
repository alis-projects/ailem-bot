// Hidden products for customers: proxy 404, server product lookup,
// cart helpers and the cart page (unit level; end to end in
// productVisibility.localdb.test.js).
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ cart: [], products: [], remove: vi.fn(), readProductPage: vi.fn(), readProductVisibility: vi.fn() }));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ cartItems: m.cart, updateQuantity: vi.fn(), removeFromCart: m.remove, getCartTotal: () => 0 }) }));
vi.mock('../hooks/useProducts', () => ({ useProducts: () => ({ featuredProducts: [] }) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/storefrontData', () => ({ readProductPage: m.readProductPage, readProductVisibility: m.readProductVisibility }));


import { CatalogContext } from '../context/CatalogContext';
import { UserContext } from '../context/UserContext';
import { CartContext } from '../context/CartContext';
import CartPage from '../components/pages/CartPage';
import { fakeCartQuoteFetch } from './helpers/fakeCartQuote';
import { getUnavailableCartItems, getVisibleCartItems } from '../utils/helpers';
import { getProductById } from '../lib/data';
import { proxy } from '../../proxy';

const A = '00000000-0000-4000-8000-00000000000a';
const H = '00000000-0000-4000-8000-00000000000b';
const D = '00000000-0000-4000-8000-00000000000d';
const line = (id, name) => ({ cartItemId: `c-${id}`, id, name, price: 50000, quantity: 1, image: '', selectedColor: null, selectedSize: null });

describe('cart helpers', () => {
  const products = [{ id: A, visible: true }, { id: H, visible: false }];
  const cart = [line(A, 'On sale'), line(H, 'Hidden'), line(D, 'Deleted')];
  test('hidden and missing products are unavailable once the catalog has loaded', () => {
    expect(getVisibleCartItems(cart, products).map(i => i.id)).toEqual([A]);
    expect(getUnavailableCartItems(cart, products).map(i => i.id)).toEqual([H, D]);
  });
  test('before the catalog has loaded nothing is marked', () => {
    expect(getVisibleCartItems(cart, [])).toEqual(cart);
    expect(getUnavailableCartItems(cart, [])).toEqual([]);
  });
});

describe('CartPage', () => {
  const renderCart = (onNavigate = vi.fn()) => render(
    <CatalogContext.Provider value={{ products: m.products }}>
      <UserContext.Provider value={{ toggleFavorite: vi.fn(), isFavorite: () => false }}>
        <CartContext.Provider value={{ addToCart: vi.fn() }}>
          <CartPage onNavigate={onNavigate} />
        </CartContext.Provider>
      </UserContext.Provider>
    </CatalogContext.Provider>
  );
  // the server catalog = the customer catalog (hidden products are not priced)
  beforeEach(() => { m.remove.mockClear(); global.fetch = fakeCartQuoteFetch(() => m.products); });

  test('an item hidden after being added is listed as unavailable, checkout is blocked until it is removed', async () => {
    m.products = [{ id: A, name: 'On sale', price: 50000, visible: true, variants: [], stock: 5 }];   // customer catalog: H not delivered
    m.cart = [line(A, 'On sale'), line(H, 'Hidden later')];
    const onNavigate = vi.fn();
    renderCart(onNavigate);
    // after the server answer (H unavailable on the server too)
    await screen.findAllByRole('button', { name: /buyurtma|checkout|rasmiylashtirish/i });
    const alert = screen.getByText("Sotuvda yo'q mahsulotlar").closest('[role="alert"]');
    expect(alert).toHaveTextContent("Sotuvda yo'q mahsulotlar");
    expect(alert).toHaveTextContent('Hidden later');
    for (const b of screen.getAllByRole('button', { name: /buyurtma|checkout|rasmiylashtirish/i })) expect(b).toBeDisabled();
    fireEvent.click(within(alert).getByRole('button', { name: 'Olib tashlash' }));
    expect(m.remove).toHaveBeenCalledWith(`c-${H}`);
  });

  test('all items on sale: no warning, checkout enabled', async () => {
    m.products = [{ id: A, name: 'On sale', price: 50000, visible: true, variants: [], stock: 5 }];
    m.cart = [line(A, 'On sale')];
    const onNavigate = vi.fn();
    renderCart(onNavigate);
    await waitFor(() => expect(screen.getAllByTestId('cart-subtotal')[0]).toHaveTextContent(/50\s?000/));
    expect(screen.queryByRole('alert')).toBeNull();
    const buttons = screen.getAllByRole('button', { name: /buyurtma|checkout|rasmiylashtirish/i });
    expect(buttons.every(b => !b.disabled)).toBe(true);
    fireEvent.click(buttons[0]);
    expect(onNavigate).toHaveBeenCalledWith('checkout');
  });

  test('only unavailable items: the empty-cart view still lets the buyer remove them', () => {
    m.products = [{ id: A, name: 'On sale', visible: true, variants: [], stock: 5 }];
    m.cart = [line(H, 'Hidden later')];
    renderCart();
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Olib tashlash' }));
    expect(m.remove).toHaveBeenCalledWith(`c-${H}`);
  });
});

describe('server product lookup (SSR page and metadata)', () => {
  test('uses the public API data, adapts it for the web and preserves server errors', async () => {
    m.readProductPage.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce({
      product: { id: D, name: 'Y', category: 'C', originalPrice: 200, variants: [{ variantId: 'v' }] }
    }).mockRejectedValueOnce(new Error('connection refused'));
    expect(await getProductById(H)).toBeNull();
    expect(await getProductById(D)).toMatchObject({
      id: D, category_name: 'C', original_price: 200, variants: [{ variant_id: 'v' }]
    });
    await expect(getProductById('00000000-0000-4000-8000-0000000000ee')).rejects.toThrow('connection refused');
    expect(await getProductById('not-a-uuid')).toBeNull();
    expect(m.readProductPage).toHaveBeenCalledTimes(3);
  });
});

describe('proxy: product pages', () => {
  beforeEach(() => { m.readProductVisibility.mockReset(); });
  const req = (path) => {
    const url = new URL(`https://www.ailem.uz${path}`);
    url.clone = () => new URL(url.href);
    return { nextUrl: url, headers: new Headers({ host: 'www.ailem.uz' }), url: url.href };
  };
  const rewritten = (res) => res.headers.get('x-middleware-rewrite');

  test('hidden or missing product -> rewrite to a 404 path via the public visibility rule', async () => {
    m.readProductVisibility.mockResolvedValue(false);
    expect(rewritten(await proxy(req(`/product/${H}`)))).toContain('/_product-not-found');
    expect(m.readProductVisibility).toHaveBeenCalledWith(H, expect.anything());
  });

  test('visible product renders; malformed ID is a 404 without a database call', async () => {
    m.readProductVisibility.mockResolvedValue(true);
    expect(rewritten(await proxy(req(`/product/${A}`)))).toBeNull();
    m.readProductVisibility.mockClear();
    expect(rewritten(await proxy(req('/product/abc')))).toContain('/_product-not-found');
    expect(m.readProductVisibility).not.toHaveBeenCalled();
  });

  test('a database failure is not rewritten as a missing product', async () => {
    m.readProductVisibility.mockRejectedValue(new Error('network'));
    expect(rewritten(await proxy(req(`/product/${A}`)))).toBeNull();
  });

  test('other pages are not checked', async () => {
    expect(rewritten(await proxy(req('/shop')))).toBeNull();
    expect(m.readProductVisibility).not.toHaveBeenCalled();
  });
});
