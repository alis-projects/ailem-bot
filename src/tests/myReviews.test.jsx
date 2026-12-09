// «Mening sharhlarim» — Sharhlar audit items 2 (groups / statuses) and 5 (old item format)
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { buildMyReviews, itemProductId, itemName } from '../utils/myReviews';

const U = 'u-1';
const P_NEW = 'a14b1f49-dcdf-4061-b73f-efd0beddc017';
const P_OLD = 'b24b1f49-dcdf-4061-b73f-efd0beddc018';
const P_PEND = 'c34b1f49-dcdf-4061-b73f-efd0beddc019';
const P_PUB = 'd44b1f49-dcdf-4061-b73f-efd0beddc020';
const products = [
  { id: P_NEW, name: 'Choyshab yangi', image: '/n.jpg' },
  { id: P_OLD, name: 'Choyshab eski (katalog)', image: '/o.jpg' },
  { id: P_PEND, name: 'Yostiq', image: '/p.jpg' },
  { id: P_PUB, name: 'Adyol', image: '/q.jpg' }
];
const orders = [
  { id: 'ORD-NEW', dbId: 'db-new', status: 'delivered', userId: U, items: [{ productId: P_NEW, productName: 'Choyshab yangi', image: '/n.jpg', quantity: 1 }, { productId: P_PEND, productName: 'Yostiq', quantity: 1 }] },
  { id: 'ORD-OLD', dbId: 'db-old', status: 'completed', userId: U, items: [{ id: P_OLD, name: 'Choyshab eski', quantity: 2 }, { id: P_PUB, name: 'Adyol', quantity: 1 }] },
  { id: 'ORD-OLD2', dbId: 'db-old2', status: 'delivered', userId: U, items: [{ id: P_OLD, name: 'Choyshab eski', quantity: 1 }] },
  { id: 'ORD-SHIP', dbId: 'db-ship', status: 'shipped', userId: U, items: [{ productId: 'e54b1f49-dcdf-4061-b73f-efd0beddc021', productName: 'Hali kelmagan' }] }
];
const reviews = [
  { id: 'r-pend', userId: U, productId: P_PEND, productName: 'Yostiq', rating: 4, comment: 'Kutilmoqda sharh', approved: false, createdAt: '2026-11-29T10:00:00Z' },
  { id: 'r-pub', userId: U, productId: P_PUB, productName: 'Unknown Product', rating: 5, comment: 'Chop etilgan', approved: true, createdAt: '2026-11-28T10:00:00Z' },
  { id: 'r-other', userId: 'u-2', productId: P_NEW, rating: 1, comment: 'boshqa', approved: true }
];

describe('order item formats', () => {
  test('product id and name from new and old items', () => {
    expect(itemProductId({ productId: P_NEW, id: 'cart-line' })).toBe(P_NEW);
    expect(itemProductId({ id: P_OLD, name: 'x' })).toBe(P_OLD);
    expect(itemProductId({ product_id: P_OLD })).toBe(P_OLD);
    expect(itemName({ id: P_OLD, name: 'Eski' })).toBe('Eski');
    expect(itemName({ id: P_OLD }, { name: 'Katalog' })).toBe('Katalog');
  });
});

describe('buildMyReviews', () => {
  const g = buildMyReviews({ orders, reviews, userId: U, products });
  test('to write: received products (new and old format) without a review, once each', () => {
    expect(g.toWrite.map(i => [i.productId, i.name, i.orderDbId])).toEqual([
      [P_NEW, 'Choyshab yangi', 'db-new'],
      [P_OLD, 'Choyshab eski', 'db-old']
    ]);
  });
  test('pending review is not counted as published', () => {
    expect(g.pending.map(r => r.id)).toEqual(['r-pend']);
    expect(g.published.map(r => r.id)).toEqual(['r-pub']);
  });
  test('published review of an old-format item gets a real name', () => {
    expect(g.published[0].name).toBe('Adyol');
  });
  test('approved later → moves from pending to published', () => {
    const after = buildMyReviews({ orders, reviews: reviews.map(r => (r.id === 'r-pend' ? { ...r, approved: true } : r)), userId: U, products });
    expect(after.pending).toHaveLength(0);
    expect(after.published.map(r => r.id).sort()).toEqual(['r-pend', 'r-pub']);
    expect(after.toWrite.map(i => i.productId)).toEqual([P_NEW, P_OLD]);
  });
  test("another customer's review does not count; not-yet-received orders are ignored", () => {
    expect(g.toWrite.some(i => i.productId === P_NEW)).toBe(true);
    expect(g.toWrite.some(i => i.name === 'Hali kelmagan')).toBe(false);
  });
});

// page
const m = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('../hooks/useOrders', () => ({ useOrders: () => ({ getUserOrders: () => orders }) }));
import { UserContext } from '../context/UserContext';
import { CatalogContext } from '../context/CatalogContext';
import MyReviewsPage from '../components/pages/MyReviewsPage';

function renderPage(rv = reviews) {
  render(
    <UserContext.Provider value={{ user: { id: U } }}>
      <CatalogContext.Provider value={{ reviews: rv, products }}>
        <MyReviewsPage onNavigate={m.navigate} />
      </CatalogContext.Provider>
    </UserContext.Provider>
  );
}

describe('«Mening sharhlarim» page', () => {
  test('three separate groups with the right headings and badges', () => {
    renderPage();
    const toWrite = document.querySelector('[data-group="to-write"]');
    const pending = document.querySelector('[data-group="pending"]');
    const published = document.querySelector('[data-group="published"]');
    expect(within(toWrite).getByRole('heading').textContent).toBe('Sharh yozish mumkin (2)');
    expect(within(pending).getByRole('heading').textContent).toBe('Moderatsiyada (1)');
    expect(within(published).getByRole('heading').textContent).toBe("E'lon qilingan (1)");
    expect(within(pending).getByText('Kutilmoqda sharh')).toBeTruthy();
    expect(within(pending).queryByText("E'lon qilingan")).toBeNull();
    expect(within(published).getByText('Chop etilgan')).toBeTruthy();
    expect(within(published).getByText('Adyol')).toBeTruthy();
    expect(within(toWrite).getByText('Choyshab eski')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Verified Purchase|Order #/);
  });
  test('old-format item opens the review form with its product id', () => {
    renderPage();
    const card = within(document.querySelector('[data-group="to-write"]')).getByText('Choyshab eski').closest('.bg-white');
    fireEvent.click(within(card).getByRole('button', { name: 'Sharh yozish' }));
    expect(m.navigate).toHaveBeenLastCalledWith('writeReview', { productId: P_OLD, orderId: 'ORD-OLD', productName: 'Choyshab eski', productImage: '/o.jpg' });
  });
  test('no published group while the only review waits for moderation', () => {
    renderPage(reviews.filter(r => r.id !== 'r-pub'));
    expect(document.querySelector('[data-group="published"]')).toBeNull();
    expect(screen.getByText('Moderatsiyada (1)')).toBeTruthy();
  });
});
