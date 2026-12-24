// Payment status page: what is shown comes from the server's access level;
// the cart is cleared only in the browser that started this payment.
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  order: null, clearPaidOrder: vi.fn(), navigate: vi.fn(), searchParams: new URLSearchParams()
}));
vi.mock('../services/api', () => ({ ordersAPI: { getSelfByRef: vi.fn(async () => m.order) } }));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ clearPaidOrder: m.clearPaidOrder }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => m.searchParams }));
vi.mock('../hooks/useAppNavigate', () => ({ useAppNavigate: () => m.navigate }));

import { ordersAPI } from '../services/api';
import PaymentStatusRoute from '../../app/(shop)/payment/status/page';
import { UserContext } from '../context/UserContext';
import { rememberOwnPayment } from '../utils/ownPayment';
import PaymentStatusPage from '../components/pages/PaymentStatusPage';

const approved = (access) => (access === 'public'
  ? { id: 'ORD-1-2', orderNumber: 'ORD-1-2', status: 'approved', access }
  : { id: 'ORD-1-2', orderNumber: 'ORD-1-2', status: 'approved', total: 100000, paymentMethod: 'payme', access });

async function open({ access, ownPending, guest = true }) {
  m.order = approved(access);
  await act(async () => {
    render(<UserContext.Provider value={{ user: { id: guest ? 'guest-1' : 'u-1', isGuest: guest } }}>
      <PaymentStatusPage orderId="ORD-1-2" paymentMethod="payme" statusToken={access === 'token' ? 't'.repeat(43) : null} ownPending={ownPending} onNavigate={vi.fn()} />
    </UserContext.Provider>);
  });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  return document.body.textContent;
}

beforeEach(() => {
  m.clearPaidOrder.mockClear();
  m.navigate.mockClear();
  ordersAPI.getSelfByRef.mockClear();
  m.searchParams = new URLSearchParams();
  localStorage.clear();
  sessionStorage.clear();
});

describe('result access and cart clearing are separate', () => {
  test.each([
    // access, ownPending → shows amount, clears cart
    ['token', false, true, false],   // Payme link with the key in ANOTHER browser
    ['token', true, true, true],     // the browser that started the payment
    ['public', true, false, true],   // old order without key, same browser
    ['public', false, false, false], // stranger
    ['owner', false, true, false]    // signed-in owner on another device
  ])('access %s, own browser %s → amount shown %s, cart cleared %s', async (access, ownPending, showsAmount, clears) => {
    const text = await open({ access, ownPending, guest: access !== 'owner' });
    expect(text).toContain('ORD-1-2');
    expect(/100000/.test(text)).toBe(showsAmount);
    expect(m.clearPaidOrder).toHaveBeenCalledTimes(clears ? 1 : 0);
  });
});

const guest = { user: { id: 'guest-1', isGuest: true } };
const asGuest = (child) => <UserContext.Provider value={guest}>{child}</UserContext.Provider>;

test('missing order ID can appear and disappear without changing hook order', async () => {
  m.order = approved('public');
  const view = render(asGuest(<PaymentStatusPage orderId={null} onNavigate={m.navigate} />));

  expect(screen.getByRole('heading', { name: "To'lov havolasi noto'g'ri" })).toBeVisible();
  expect(ordersAPI.getSelfByRef).not.toHaveBeenCalled();

  view.rerender(asGuest(<PaymentStatusPage orderId="ORD-1-2" onNavigate={m.navigate} />));
  expect(await screen.findByRole('heading', { name: 'Muvaffaqiyatli' })).toBeVisible();
  expect(ordersAPI.getSelfByRef).toHaveBeenCalledExactlyOnceWith('ORD-1-2', null);

  view.rerender(asGuest(<PaymentStatusPage orderId={null} onNavigate={m.navigate} />));
  expect(screen.getByRole('heading', { name: "To'lov havolasi noto'g'ri" })).toBeVisible();
  expect(ordersAPI.getSelfByRef).toHaveBeenCalledTimes(1);
  expect(m.clearPaidOrder).not.toHaveBeenCalled();
});

test.each(['rejected', 'failed'])('%s payment sends the customer back to the intact cart', async (status) => {
  m.order = { ...approved('token'), status };
  render(asGuest(<PaymentStatusPage orderId="ORD-1-2" ownPending onNavigate={m.navigate} />));

  expect(await screen.findByText("To'lov bekor qilindi")).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Savatga qaytish' }));
  expect(m.navigate).toHaveBeenCalledExactlyOnceWith('cart');
  expect(m.clearPaidOrder).not.toHaveBeenCalled();
});

test('the paid lines survive the return from Payme and go to the cart with the order number', async () => {
  const items = [{ productId: 'A', variantId: null, color: null, size: null, quantity: 2 }];
  rememberOwnPayment({ orderId: 'ORD-1-2', items });   // GlobalEffects, before pendingPayment is removed
  m.searchParams = new URLSearchParams('order=ORD-1-2&method=payme');
  m.order = approved('token');
  render(asGuest(<PaymentStatusRoute />));
  await waitFor(() => expect(m.clearPaidOrder).toHaveBeenCalledExactlyOnceWith('ORD-1-2', items));
});

test('a payment started before the lines were kept still belongs to this browser', async () => {
  sessionStorage.setItem('ownPayment:ORD-1-2', '1');
  m.searchParams = new URLSearchParams('order=ORD-1-2&method=payme');
  m.order = approved('token');
  render(asGuest(<PaymentStatusRoute />));
  await waitFor(() => expect(m.clearPaidOrder).toHaveBeenCalledExactlyOnceWith('ORD-1-2', null));
});

test('a changed order URL uses its own token and ignores the previous approved response', async () => {
  const first = 'ORD-1-2';
  const second = 'ORD-3-4';
  const firstToken = 'a'.repeat(43);
  const secondToken = 'b'.repeat(43);
  localStorage.setItem('pendingPayment', JSON.stringify({ orderId: first, statusToken: firstToken }));
  sessionStorage.setItem('orderStatusToken:' + second, secondToken);

  let resolveFirst;
  const firstResult = new Promise(resolve => { resolveFirst = resolve; });
  ordersAPI.getSelfByRef.mockImplementationOnce(() => firstResult);
  ordersAPI.getSelfByRef.mockResolvedValueOnce({
    ...approved('token'), id: second, orderNumber: second
  });

  m.searchParams = new URLSearchParams('order=' + first + '&method=payme');
  const view = render(asGuest(<PaymentStatusRoute />));
  await waitFor(() => expect(ordersAPI.getSelfByRef).toHaveBeenCalledWith(first, firstToken));

  m.searchParams = new URLSearchParams('order=' + second + '&method=payme');
  view.rerender(asGuest(<PaymentStatusRoute />));
  expect(await screen.findByText(second)).toBeVisible();
  expect(ordersAPI.getSelfByRef).toHaveBeenLastCalledWith(second, secondToken);

  await act(async () => resolveFirst(approved('token')));
  expect(screen.queryByText(first)).not.toBeInTheDocument();
  expect(screen.getByText(second)).toBeVisible();
  expect(m.clearPaidOrder).not.toHaveBeenCalled();
});

test('a pending payment times out after six checks without clearing its own cart', async () => {
  vi.useFakeTimers();
  try {
    m.order = { ...approved('token'), status: 'pending' };
    render(asGuest(<PaymentStatusPage orderId="ORD-1-2" ownPending onNavigate={m.navigate} />));

    await act(async () => { await vi.advanceTimersByTimeAsync(18000); });
    expect(screen.getByRole('heading', { name: "To'lov tekshirilmoqda" })).toBeVisible();
    expect(ordersAPI.getSelfByRef).toHaveBeenCalledTimes(6);
    expect(m.clearPaidOrder).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
