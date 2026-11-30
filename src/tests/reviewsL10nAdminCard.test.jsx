// Reviews: Uzbek placeholder / photo descriptions; admin card shows the linked
// order and «Tasdiqlangan xarid» (admin only).
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';

vi.mock('../context/ToastContext', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => async () => false }));
vi.mock('../components/admin/shared/ReviewPhotos', () => ({ default: () => null }));
vi.mock('../services/api', () => ({ reviewsAPI: { getEligibility: vi.fn(async () => 'login') } }));
import { AdminContext } from '../context/AdminContext';
import { UserContext } from '../context/UserContext';
import ReviewsSection, { reviewOrderLabel } from '../components/admin/sections/ReviewsSection';
import ReviewSection from '../components/product/ReviewSection';
import { buildMyReviews } from '../utils/myReviews';

const orders = [{ id: 'ORD-1795614637824-38', orderNumber: 'ORD-1795614637824-38', dbId: '6f1c2f7e-1111-4222-8333-944444444444' }];
const base = { rating: 5, comment: 'Yaxshi mahsulot', approved: false, productName: 'Choyshab', userName: 'Stend' };

describe('admin card: linked order and verified purchase', () => {
  test('order found among loaded orders → its number', () => {
    expect(reviewOrderLabel({ orderId: orders[0].dbId }, orders)).toEqual({ number: 'ORD-1795614637824-38' });
  });
  test('order not loaded (yet) → the id; no order → nothing', () => {
    expect(reviewOrderLabel({ orderId: 'x-1' }, [])).toEqual({ id: 'x-1' });
    expect(reviewOrderLabel({ orderId: null }, orders)).toBeNull();
  });
  test('card shows «Buyurtma #…» and «✓ Tasdiqlangan xarid»', () => {
    const reviews = [
      { ...base, id: 'r1', orderId: orders[0].dbId, verified: true },
      { ...base, id: 'r2', orderId: null, verified: false, userName: 'Boshqa' }
    ];
    render(<AdminContext.Provider value={{ reviews, orders, approveReview: vi.fn(), deleteReview: vi.fn() }}><ReviewsSection /></AdminContext.Provider>);
    const marks = document.querySelectorAll('[data-review-purchase]');
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toContain('Buyurtma #ORD-1795614637824-38');
    expect(marks[0].textContent).toContain('✓ Tasdiqlangan xarid');
    expect(document.body.textContent).not.toMatch(/Verified|Order #|Unknown Product/);
  });
});

describe('storefront keeps orders private and speaks Uzbek', () => {
  test('product page review list: no order number, Uzbek photo description', async () => {
    const product = { id: 'p1', name: 'Choyshab', reviews: [{ id: 'r1', userName: 'Stend', rating: 5, comment: 'Zo‘r', approved: true, verified: true, images: ['/api/review-photos/a'], orderId: orders[0].dbId }] };
    render(<UserContext.Provider value={{ user: { id: 'g', isGuest: true } }}><ReviewSection product={product} onNavigate={vi.fn()} /></UserContext.Provider>);
    expect(document.body.textContent).not.toMatch(/ORD-|Buyurtma #/);
    expect(screen.getByAltText('Sharh rasmi 1')).toBeTruthy();
    expect(document.querySelector('img[alt^="Review"]')).toBeNull();
  });
});

test('«Mening sharhlarim» still replaces the placeholder name (old and new) with the real one', () => {
  const g = buildMyReviews({
    orders: [], userId: 'u', products: [{ id: 'p1', name: 'Adyol' }, { id: 'p2', name: 'Yostiq' }],
    reviews: [
      { id: 'a', userId: 'u', productId: 'p1', productName: "Noma'lum mahsulot", approved: true },
      { id: 'b', userId: 'u', productId: 'p2', productName: 'Unknown Product', approved: true }
    ]
  });
  expect(g.published.map(r => r.name).sort()).toEqual(['Adyol', 'Yostiq']);
});
