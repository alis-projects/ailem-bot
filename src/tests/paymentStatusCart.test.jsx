// Payment status page: what is shown comes from the server's access level;
// the cart is cleared only in the browser that started this payment.
import React from 'react';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ order: null, clearCart: vi.fn() }));
vi.mock('../services/api', () => ({ ordersAPI: { getSelfByRef: vi.fn(async () => m.order) } }));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ clearCart: m.clearCart }) }));
import { UserContext } from '../context/UserContext';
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

beforeEach(() => { m.clearCart.mockClear(); document.body.innerHTML = ''; });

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
    expect(m.clearCart).toHaveBeenCalledTimes(clears ? 1 : 0);
  });
});
