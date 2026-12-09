import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeCartQuoteFetch } from './helpers/fakeCartQuote';
import { priceOrder, SELF_PICKUP_COURIER } from '../lib/orderPricing';
import { formatPrice } from '../utils/helpers';

const m = vi.hoisted(() => ({ cart: [], products: [] }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../services/api', async (importOriginal) => ({ ...(await importOriginal()), stockNotificationsAPI: { isSubscribed: vi.fn().mockResolvedValue(false) } }));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }));
vi.mock('./../components/product/APlusContent', () => ({ default: () => null }));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ cartItems: m.cart, updateQuantity: vi.fn(), removeFromCart: vi.fn() }) }));
vi.mock('../hooks/useProducts', () => ({ useProducts: () => ({ featuredProducts: [] }) }));

import ProductDetails from '../components/product/ProductDetails';
import CartPage from '../components/pages/CartPage';
import { UserContext } from '../context/UserContext';
import { CartContext } from '../context/CartContext';
import { CatalogContext } from '../context/CatalogContext';

// ---------------------------------------------------------------- catalog
// Plain product, retail price changed from 120 000 (when it was put in the
// cart) to 100 000; shared tiers 5+ = 90 000
const PLAIN = { id: 'plain', name: 'Choyshab', price: 100000, stock: 50, visible: true, variants: [],
  volume_pricing: [{ min_qty: 5, max_qty: null, price: 90000 }] };
// Variants: «Oq» has its OWN tiers (3-9 = 70 000, 10+ = 65 000) and price
// 80 000; «Qora» has no own price/tiers → product price 60 000 + shared 4+ = 55 000
const VAR = { id: 'var', name: 'Dasturxon', price: 60000, stock: 0, visible: true,
  volume_pricing: [{ min_qty: 4, max_qty: null, price: 55000 }],
  variants: [
    { variant_id: 'oq', color: 'Oq', size: 'Katta', stock: 50, price: 80000, volume_pricing: [{ min_qty: 3, max_qty: 9, price: 70000 }, { min_qty: 10, max_qty: null, price: 65000 }] },
    { variant_id: 'qora', color: 'Qora', size: 'Katta', stock: 50, price: null, volume_pricing: null }
  ] };
const PRODUCTS = [PLAIN, VAR];
// the cart page asks POST /api/cart/quote; this answers with the real server rules
let serverCatalog = PRODUCTS;
beforeEach(() => { serverCatalog = PRODUCTS; global.fetch = fakeCartQuoteFetch(() => serverCatalog); });

// cart lines as CartContext stores them (old prices)
const line = (id, quantity, over = {}) => ({ cartItemId: `${id}-${over.variantId || ''}`, id, name: id, quantity, image: 'x.jpg', ...over });
const server = (cart) => priceOrder({
  products: PRODUCTS, delivery: { courier: SELF_PICKUP_COURIER },
  lines: cart.map(i => ({ productId: i.id, variantId: i.variantId, color: i.selectedColor, size: i.selectedSize, quantity: i.quantity }))
});
describe('cart with products that share an old bulk threshold', () => {
  const SOCHIQ = { id: 'tg-a', name: 'Sochiq', price: 50000, stock: 50, visible: true, variants: [], volume_pricing: [{ min_qty: 5, max_qty: null, price: 45000 }] };
  const PLED = { id: 'tg-b', name: 'Pled', price: 80000, stock: 50, visible: true, variants: [], volume_pricing: [{ min_qty: 5, max_qty: null, price: 70000 }] };
  const MIXED = [SOCHIQ, PLED];
  const cart = () => [
    { cartItemId: 'tg-a', id: 'tg-a', name: 'Sochiq', quantity: 3, price: 50000, image: 'x.jpg' },
    { cartItemId: 'tg-b', id: 'tg-b', name: 'Pled', quantity: 2, price: 80000, image: 'x.jpg' }
  ];

  test('uses regular prices for both products', async () => {
    m.cart = cart();
    serverCatalog = MIXED;
    render(
      <CatalogContext.Provider value={{ products: MIXED }}>
        <UserContext.Provider value={{ user: null, toggleFavorite: vi.fn(), isFavorite: () => false }}>
          <CartContext.Provider value={{ addToCart: vi.fn() }}><CartPage onNavigate={vi.fn()} /></CartContext.Provider>
        </UserContext.Provider>
      </CatalogContext.Provider>
    );
    await waitFor(() => expect(screen.getAllByTestId('cart-subtotal')[0]).toHaveTextContent(formatPrice(310000)));
    expect(screen.getAllByTestId('line-total').map(node => node.textContent))
      .toEqual([formatPrice(150000), formatPrice(160000)]);
    expect(screen.queryByText(/Tejadingiz|Hajm bo'yicha chegirma|Yana .* dona qo'shing/)).toBeNull();
  });
});

describe('pages', () => {
  const ctx = (children) => (
    <CatalogContext.Provider value={{ products: PRODUCTS }}>
      <UserContext.Provider value={{ user: null, toggleFavorite: vi.fn(), isFavorite: () => false }}>
        <CartContext.Provider value={{ addToCart: vi.fn() }}>{children}</CartContext.Provider>
      </UserContext.Provider>
    </CatalogContext.Provider>
  );

  test('cart page: an old line shows the current price, the subtotal equals the server', async () => {
    m.cart = [line('plain', 5, { price: 120000 }), line('var', 3, { price: 85000, variantId: 'oq', selectedColor: 'Oq', selectedSize: 'Katta' })];
    render(ctx(<CartPage onNavigate={vi.fn()} />));
    const s = server(m.cart).subtotal;                                    // 5 × 100 000 + 3 × 80 000
    expect(s).toBe(740000);
    await waitFor(() => expect(screen.getAllByTestId('cart-subtotal')[0]).toHaveTextContent(formatPrice(s)));
    expect(screen.getAllByText(formatPrice(100000)).length).toBeGreaterThan(0);
    // both lines were added at old prices (120 000 → 100 000; variant 85 000 → 80 000)
    expect(screen.getAllByRole('note').map(n => n.textContent)).toEqual([
      `Narx o'zgardi: savatga ${formatPrice(120000)} da qo'shilgan`,
      `Narx o'zgardi: savatga ${formatPrice(85000)} da qo'shilgan`
    ]);
    expect(screen.queryByText(formatPrice(120000), { selector: 'p.text-lg' })).toBeNull();
    expect(screen.getAllByText(formatPrice(s)).length).toBeGreaterThan(0);
  });

  test.each([
    ['plain product', PLAIN, 100000, 5],
    ['variant with its own price', VAR, 80000, 3],
    ['variant that uses the product price', { ...VAR, variants: [VAR.variants[1]], colors: ['Qora'] }, 60000, 4]
  ])('%s: the product button uses the unit price at all quantities', (_, product, unitPrice, qty) => {
    render(ctx(<ProductDetails product={{ ...product, images: ['a.jpg'], image: 'a.jpg', description: '', reviews: [] }} onAddToCart={vi.fn()} />));
    const button = () => screen.getByRole('button', { name: /Savatga qo'shish/ }).textContent;
    expect(button()).toContain(formatPrice(unitPrice));
    const plus = () => screen.getAllByRole('button').find(b => b.querySelector('svg.lucide-plus'));
    for (let i = 1; i < qty; i++) fireEvent.click(plus());
    expect(button()).toContain(formatPrice(unitPrice * qty));
    expect(screen.queryByText(/Ulgurji/)).toBeNull();
  });
});
