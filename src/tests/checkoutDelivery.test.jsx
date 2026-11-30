import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import CheckoutPage from '../components/pages/CheckoutPage';
import { AdminContext } from '../context/AdminContext';
import { PickupPointsContext } from '../context/PickupPointsContext';
import { ShippingRatesProvider } from '../context/ShippingRatesContext';
import { UserContext } from '../context/UserContext';
import { DELIVERY_RATE_UNAVAILABLE } from '../utils/deliveryCharge';
import { formatPrice } from '../utils/helpers';
import { t } from '../utils/translation-fallback';

const loadRates = vi.hoisted(() => vi.fn());
vi.mock('../services/api', () => ({ shippingRatesAPI: { getAll: loadRates } }));
vi.mock('../hooks/useBackButton', () => ({ useBackButton: vi.fn() }));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ cartItems: [{ id: 'p1', quantity: 2 }] }) }));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ warning: vi.fn() }) }));

const user = { id: 'guest', name: 'Test buyer', phone: '+998900000000', isGuest: true, bonusPoints: 0 };
const point = { id: 1, address: 'Test punkt', city: 'Jizzax', state: 'JIzzax viloyat' };
const rates = [{ courier: 'UzPost', state: 'Jizzax viloyat', firstKg: 15000, additionalKg: 3000 }];
const pickupPoints = {
  getCourierServices: () => ['UzPost'],
  getStatesByCourier: () => [point.state],
  getCitiesByCourierAndState: () => [point.city],
  getPickupPointsByCourierStateCity: () => [point]
};

function renderCheckout() {
  const onNavigate = vi.fn();
  render(
    <UserContext.Provider value={{ user }}>
      <AdminContext.Provider value={{ products: [{ id: 'p1', price: 100000, weight: 0.6 }] }}>
        <PickupPointsContext.Provider value={pickupPoints}>
          <ShippingRatesProvider><CheckoutPage onNavigate={onNavigate} /></ShippingRatesProvider>
        </PickupPointsContext.Provider>
      </AdminContext.Provider>
    </UserContext.Provider>
  );
  return onNavigate;
}

function choose(placeholder, option) {
  fireEvent.click(screen.getByRole('button', { name: `-- ${t(placeholder)} --` }));
  fireEvent.click(screen.getByRole('button', { name: option }));
}

function chooseCity() {
  choose('checkout.chooseCourier', 'UzPost');
  choose('checkout.chooseState', point.state);
  choose('checkout.selectCity', point.city);
}

const continueButton = () => screen.getByRole('button', { name: t('checkout.placeOrder') });

beforeEach(() => loadRates.mockReset());

test('shows the configured fee and payable total after choosing a point', async () => {
  loadRates.mockResolvedValue(rates);
  const onNavigate = renderCheckout();
  chooseCity();
  expect(screen.getByText('Punktni tanlang')).toBeInTheDocument();
  expect(screen.queryByText(formatPrice(18000))).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio'));
  expect(await screen.findByText(formatPrice(18000))).toBeInTheDocument();
  expect(screen.getByText(formatPrice(218000))).toBeInTheDocument();
  fireEvent.click(continueButton());
  expect(onNavigate).toHaveBeenCalledWith('payment', { checkoutData: expect.objectContaining({ deliveryFee: 18000, total: 218000 }) });
});

test('distinguishes a failed tariff load from a missing tariff and allows retrying', async () => {
  loadRates.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]).mockResolvedValue(rates);
  const onNavigate = renderCheckout();
  chooseCity();
  fireEvent.click(screen.getByRole('radio'));
  expect(await screen.findByRole('alert')).toHaveTextContent("tariflarini yuklab bo'lmadi");
  expect(continueButton()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Qayta urinish' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(DELIVERY_RATE_UNAVAILABLE);
  expect(screen.queryByText('Bepul')).not.toBeInTheDocument();
  expect(continueButton()).toBeDisabled();
  expect(onNavigate).not.toHaveBeenCalled();
});
