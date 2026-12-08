import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import CashierMode from '../components/cashier/CashierMode';
import { UserContext } from '../context/UserContext';
import { ordersAPI, productsAPI } from '../services/api';
import { formatPrice } from '../utils/helpers';

vi.mock('../services/api', () => ({
  productsAPI: { getAll: vi.fn(), getByBarcode: vi.fn(), update: vi.fn() },
  ordersAPI: { getCashierOrders: vi.fn(), create: vi.fn() },
  walkInCustomersAPI: {}
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() })
}));

test('POS displays and records regular prices even when products and variants have bulk tiers', async () => {
  const tiers = [{ min_qty: 2, max_qty: null, price: 40000 }];
  const towel = { id: 'towel', name: 'Sochiq', price: 100000, stock: 10, volume_pricing: tiers };
  const sheet = { id: 'sheet', name: 'Choyshab', price: 60000, stock: 10, volume_pricing: tiers };
  const white = { variant_id: 'white', color: 'Oq', size: 'Katta', price: 75000, volume_pricing: tiers };
  const black = { variant_id: 'black', color: 'Qora', size: 'Katta', price: 0 };
  productsAPI.getAll.mockResolvedValue([towel, sheet]);
  productsAPI.getByBarcode
    .mockResolvedValueOnce(towel)
    .mockResolvedValueOnce(towel)
    .mockResolvedValueOnce({ ...sheet, matchedVariant: white })
    .mockResolvedValueOnce({ ...sheet, matchedVariant: black });
  ordersAPI.getCashierOrders.mockResolvedValue([]);
  ordersAPI.create.mockResolvedValue({ order_number: 'POS-TEST' });

  render(
    <UserContext.Provider value={{ user: { id: 'cashier', name: 'Test cashier' } }}>
      <CashierMode />
    </UserContext.Provider>
  );

  const barcode = await screen.findByPlaceholderText('Shtrix-kodni kiriting...');
  for (const code of ['101', '101', '201', '202']) {
    fireEvent.change(barcode, { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'Qidirish' }));
    await waitFor(() => expect(barcode).toHaveValue(''));
  }
  expect(screen.getByText(formatPrice(335000))).toBeVisible();
  expect(screen.getByText(`${formatPrice(100000)} x 2`)).toBeVisible();
  expect(screen.getByText(`${formatPrice(75000)} x 1`)).toBeVisible();
  expect(screen.getByText(`${formatPrice(60000)} x 1`)).toBeVisible();
  expect(screen.queryByText(/^\(-/)).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Cash Checkout' }));
  fireEvent.change(screen.getByPlaceholderText('Enter amount...'), { target: { value: '330000' } });
  const complete = screen.getByRole('button', { name: 'Complete Sale' });
  expect(complete).toBeDisabled();
  fireEvent.change(screen.getByPlaceholderText('Enter amount...'), { target: { value: '350000' } });
  expect(screen.getByText(formatPrice(15000))).toBeVisible();
  fireEvent.click(complete);

  expect(ordersAPI.create).toHaveBeenCalledOnce();
  const [order] = ordersAPI.create.mock.calls[0];
  expect(order).toMatchObject({
    subtotal: 335000,
    total: 335000,
    cash_received: 350000,
    change_given: 15000,
    items: [
      { id: 'towel', quantity: 2, price: 100000, basePrice: 100000 },
      { id: 'sheet', variantId: 'white', quantity: 1, price: 75000, basePrice: 75000 },
      { id: 'sheet', variantId: 'black', quantity: 1, price: 60000, basePrice: 60000 }
    ]
  });
  expect(order.items[1].variant).not.toHaveProperty('volume_pricing');
  expect(await screen.findByText('Buyurtma: #POS-TEST')).toBeVisible();
});
