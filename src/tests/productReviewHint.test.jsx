// Product page review block: hint by the visitor's state (Sharhlar audit item 6)
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ getEligibility: vi.fn() }));
vi.mock('../services/api', () => ({ reviewsAPI: { getEligibility: m.getEligibility } }));
import { UserContext } from '../context/UserContext';
import ReviewSection from '../components/product/ReviewSection';

const product = { id: 'a14b1f49-dcdf-4061-b73f-efd0beddc017', name: 'Choyshab', image: '/c.jpg', reviews: [] };
const nav = vi.fn();

async function show(user, state) {
  if (state instanceof Error) m.getEligibility.mockRejectedValue(state); else m.getEligibility.mockResolvedValue(state);
  await act(async () => {
    render(<UserContext.Provider value={{ user }}><ReviewSection product={product} onNavigate={nav} /></UserContext.Provider>);
  });
  return document.querySelector('[data-review-state]')?.dataset.reviewState ?? null;
}
const customer = { id: 'u-1', isGuest: false, telegramId: 1 };

beforeEach(() => { m.getEligibility.mockReset(); nav.mockReset(); document.body.innerHTML = ''; });

test('guest: offer to sign in and come back to the product; no server call', async () => {
  expect(await show({ id: 'guest', isGuest: true }, 'can_write')).toBe('login');
  expect(m.getEligibility).not.toHaveBeenCalled();
  expect(screen.getByText('Sharh yozish uchun tizimga kiring')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Kirish/ }));
  expect(nav).toHaveBeenCalledWith('login', { returnTo: `product/${product.id}` });
});

test('delivered, no review: «Sharh yozish» opens the review page', async () => {
  expect(await show(customer, 'can_write')).toBe('can_write');
  expect(m.getEligibility).toHaveBeenCalledWith(product.id, expect.any(String));
  fireEvent.click(screen.getByRole('button', { name: 'Sharh yozish' }));
  expect(nav).toHaveBeenCalledWith('writeReview', { productId: product.id, productName: 'Choyshab', productImage: '/c.jpg' });
});

test('own review waiting → «Moderatsiyada»; never the purchase hint', async () => {
  expect(await show(customer, 'pending')).toBe('pending');
  expect(screen.getByText('Sharhingiz moderatsiyada')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/xarid qiling/);
});

test("own review approved → «E'lon qilingan»", async () => {
  expect(await show(customer, 'published')).toBe('published');
  expect(screen.getByText("Sharhingiz e'lon qilingan")).toBeTruthy();
});

test('no delivered purchase → explained, no write button', async () => {
  expect(await show(customer, 'not_received')).toBe('not_received');
  expect(screen.getByText("Mahsulotni qabul qilganingizdan keyin sharh qoldirishingiz mumkin")).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Sharh yozish' })).toBeNull();
});

test('server error → no claim at all', async () => {
  expect(await show(customer, new Error('500'))).toBeNull();
  expect(document.body.textContent).not.toMatch(/xarid qiling|Sharh yozish|moderatsiyada/);
});
