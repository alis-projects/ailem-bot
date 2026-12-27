// The payment page after the server refused an order with 429: pressing again
// repeats the same attempt. Real page, API client, routes and limiter.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { POST as orders } from '../../app/api/orders/route';
import PaymentPage from '../components/pages/PaymentPage';
import { ToastProvider } from '../context/ToastContext';
import { UserContext } from '../context/UserContext';
import { ANNA, PRODUCT, browserFetch, placedOrders, resetWorld, world } from './helpers/twoCustomers';

const m = vi.hoisted(() => ({ payme: vi.fn(() => '#pay') }));
vi.mock('../lib/supabase-server', async () => {
  const { database } = await import('./helpers/twoCustomers');
  return { createServerSupabaseClient: database };
});
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../services/payme', () => ({ generatePaymeLink: m.payme }));
vi.mock('../hooks/useBackButton', () => ({ useBackButton: vi.fn() }));
const cart = [{ id: PRODUCT, name: 'Choyshab', price: 1, quantity: 1 }];
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ cartItems: cart }) }));

const anna = { id: ANNA, telegramId: '42', name: 'Anna', phone: '+998900000001', isGuest: false };
const guest = { id: 'guest-1', name: 'Mehmon', isGuest: true };
const delivery = { courier: "O'zi olib ketish", fullName: 'Anna', phone: '+998 90 000 00 01' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  resetWorld();
  localStorage.clear();
  m.payme.mockClear();
  vi.stubGlobal('fetch', vi.fn(browserFetch({ '/api/orders': orders })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test.each([['a customer', anna], ['a guest', guest]])('%s pays once after a refusal', async (_name, user) => {
  if (user.isGuest) world.session = null;
  render(<UserContext.Provider value={{ user }}><PaymentPage checkoutData={{ ...delivery, customerId: user.isGuest ? null : user.id, quotedTotal: 100000 }} onNavigate={vi.fn()} /></UserContext.Provider>, { wrapper: ToastProvider });
  const pay = await screen.findByRole('button', { name: /payme/i });
  await waitFor(() => expect(pay).toBeEnabled());
  const body = JSON.stringify({ account: user.isGuest ? 'guest' : 'user', mode: 'create', expectedTotal: 1, items: [{ productId: PRODUCT, quantity: 1 }], delivery });
  for (let i = 0; i < 30; i++) expect((await fetch('/api/orders', { method: 'POST', headers: { 'x-ailem-customer': ANNA }, body })).status).toBe(409);

  const keys = () => fetch.mock.calls.map(([, init]) => init.headers['Idempotency-Key']).filter(Boolean);
  fireEvent.click(pay);
  const again = await screen.findByRole('button', { name: /qayta/i });
  expect(placedOrders()).toHaveLength(0);
  expect(m.payme).not.toHaveBeenCalled();

  vi.setSystemTime(Date.now() + 61_000);
  await waitFor(() => expect(again).toBeEnabled());
  fireEvent.click(again);
  await waitFor(() => expect(m.payme).toHaveBeenCalledTimes(1));
  expect(placedOrders()).toHaveLength(1);
  expect(keys()).toHaveLength(2);
  expect(new Set(keys()).size).toBe(1);
});
