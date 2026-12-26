// CheckoutPage: every amount comes from the server cart quote
// (POST /api/cart/quote); «Hisoblanmoqda…» and no way forward while it is
// recalculating; required delivery fields are checked on their own.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import CheckoutPage, { CALCULATING_LABEL, missingCheckoutFields } from '../components/pages/CheckoutPage';
import { PickupPointsContext } from '../context/PickupPointsContext';
import { UserContext } from '../context/UserContext';
import { formatPrice } from '../utils/helpers';
import { t } from '../utils/translation-fallback';

const m = vi.hoisted(() => ({ calls: [], toast: { warning: vi.fn() } }));
vi.mock('../services/api', async () => {
  const actual = await vi.importActual('../services/api');
  return {
    checkoutAccount: actual.checkoutAccount,
    checkoutCustomer: actual.checkoutCustomer,
    checkoutItems: actual.checkoutItems,
    usersAPI: { updateSelf: vi.fn(() => Promise.resolve()) },
    checkoutAPI: {
      cartQuote: (req, opts) => new Promise((resolve, reject) => { m.calls.push({ req, opts, resolve, reject }); })
    }
  };
});
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../hooks/useBackButton', () => ({ useBackButton: vi.fn() }));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ cartItems: [{ id: 'p1', name: 'Choyshab', quantity: 2 }] }) }));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));

const guest = { id: 'guest', name: 'Test buyer', phone: '+998900000000', isGuest: true };
const member = { id: 'u1', telegramId: '555', name: 'Test buyer', phone: '+998901112233', isGuest: false };
const point = { id: 1, address: 'Test punkt', city: 'Jizzax', state: 'Jizzax viloyat' };
const pickupPoints = {
  getCourierServices: () => ['UzPost'],
  getStatesByCourier: () => [point.state],
  getCitiesByCourierAndState: () => [point.city],
  getPickupPointsByCourierStateCity: () => [point]
};
const line = (over = {}) => ({ index: 0, productId: 'p1', quantity: 2, status: 'ok', price: 100000, lineTotal: 200000, ...over });
const bonus = (over = {}) => ({ balance: 0, pointValue: 1, maxPoints: 40000, available: 0, used: 0, discount: 0, ...over });
const q = (over = {}) => ({ account: 'guest', lines: [line()], subtotal: 200000, delivery: null, bonus: bonus(), problems: [], valid: false, total: null, ...over });

function renderCheckout(user = guest) {
  const onNavigate = vi.fn();
  render(
    <UserContext.Provider value={{ user }}>
      <PickupPointsContext.Provider value={pickupPoints}>
        <CheckoutPage onNavigate={onNavigate} />
      </PickupPointsContext.Provider>
    </UserContext.Provider>
  );
  return onNavigate;
}
const answer = async (quote, i = m.calls.length - 1) => { await act(async () => { m.calls[i].resolve(quote); }); };
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 450)); });
function choose(placeholder, option) {
  fireEvent.click(screen.getByRole('button', { name: `-- ${t(placeholder)} --` }));
  fireEvent.click(screen.getByRole('button', { name: option }));
}
const continueButton = () => screen.getByRole('button', { name: new RegExp(`${t('checkout.placeOrder')}|${CALCULATING_LABEL}`) });

beforeEach(() => { m.calls = []; m.toast.warning.mockClear(); });

test('no amount is shown or usable until the server answers', async () => {
  renderCheckout();
  expect(screen.getByTestId('checkout-subtotal')).toHaveTextContent(CALCULATING_LABEL);
  expect(screen.getByTestId('checkout-total')).toHaveTextContent(CALCULATING_LABEL);
  expect(continueButton()).toBeDisabled();
  await act(async () => {});
  expect(m.calls).toHaveLength(1);
  expect(m.calls[0].req).toEqual({ account: 'guest', items: [{ productId: 'p1', color: null, size: null, quantity: 2 }], useBonusPoints: false });
  await answer(q());
  expect(screen.getByTestId('checkout-subtotal')).toHaveTextContent(formatPrice(200000));
  expect(screen.getByTestId('checkout-total')).toHaveTextContent('—');
});

test('pickup point: priced by the server, «Hisoblanmoqda…» while recalculating, continues with the server total', async () => {
  const onNavigate = renderCheckout();
  await act(async () => {});
  await answer(q());
  choose('checkout.chooseCourier', 'UzPost');
  choose('checkout.chooseState', point.state);
  choose('checkout.selectCity', point.city);
  expect(screen.getByText('Punktni tanlang')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio'));
  expect(screen.getByTestId('checkout-total')).toHaveTextContent(CALCULATING_LABEL);
  expect(continueButton()).toBeDisabled();
  await settle();
  const last = m.calls.at(-1);
  expect(last.req.delivery).toEqual({ courier: 'UzPost', pickupPointId: 1 });
  await answer(q({ delivery: { courier: 'UzPost', fee: 18000, shippingPaymentType: 'prepaid' }, valid: true, total: 218000 }));
  expect(screen.getByText(formatPrice(18000))).toBeInTheDocument();
  expect(screen.getByTestId('checkout-total')).toHaveTextContent(formatPrice(218000));
  await act(async () => { fireEvent.click(continueButton()); });
  expect(onNavigate).toHaveBeenCalledWith('payment', { checkoutData: expect.objectContaining({ deliveryFee: 18000, total: 218000, quotedTotal: 218000, courier: 'UzPost' }) });
});

test('typing a name or an address does not re-price', async () => {
  renderCheckout();
  await act(async () => {});
  await answer(q());
  choose('checkout.chooseCourier', 'BTS');
  await settle();
  await answer(q({ delivery: { courier: 'BTS', fee: 0, shippingPaymentType: 'postpaid' }, valid: true, total: 200000 }));
  const n = m.calls.length;
  fireEvent.change(screen.getByPlaceholderText("Viloyat, shahar, ko'cha, uy raqami..."), { target: { value: 'Samarqand' } });
  fireEvent.change(screen.getByDisplayValue('Test buyer'), { target: { name: 'fullName', value: 'Boshqa ism' } });
  await settle();
  expect(m.calls).toHaveLength(n);
  expect(continueButton()).toBeEnabled();
});

test('a tariff missing on the server: the reason is shown and the buyer cannot continue', async () => {
  const onNavigate = renderCheckout();
  await act(async () => {});
  await answer(q());
  choose('checkout.chooseCourier', 'UzPost');
  choose('checkout.chooseState', point.state);
  choose('checkout.selectCity', point.city);
  fireEvent.click(screen.getByRole('radio'));
  await settle();
  await answer(q({ delivery: { courier: 'UzPost', code: 'DELIVERY_RATE_UNAVAILABLE', message: 'Boshqa punktni tanlang' }, problems: [{ code: 'DELIVERY_RATE_UNAVAILABLE', message: 'Boshqa punktni tanlang' }] }));
  expect(screen.getByRole('alert')).toHaveTextContent('Boshqa punktni tanlang');
  expect(screen.getByText('Narx mavjud emas')).toBeInTheDocument();
  expect(continueButton()).toBeDisabled();
  expect(onNavigate).not.toHaveBeenCalled();
});

test('problem lines are named from the cart and block the way to payment', async () => {
  const onNavigate = renderCheckout();
  await act(async () => {});
  await answer(q({ lines: [line({ status: 'out_of_stock', requested: 2, available: 1, code: 'OUT_OF_STOCK', message: 'Omborda faqat 1 dona qoldi' })], problems: [{ code: 'OUT_OF_STOCK', message: 'x' }] }));
  expect(screen.getByRole('alert')).toHaveTextContent('«Choyshab»: Omborda faqat 1 dona qoldi');
  expect(continueButton()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Savatga qaytish' }));
  expect(onNavigate).toHaveBeenCalledWith('cart');
});

test('required delivery fields are checked separately from a priceable quote', async () => {
  const onNavigate = renderCheckout();
  await act(async () => {});
  await answer(q());
  choose('checkout.chooseCourier', 'Yandex');
  await settle();
  // the server can price Yandex without district and address (valid = priceable)
  await answer(q({ delivery: { courier: 'Yandex', fee: 0, shippingPaymentType: 'postpaid' }, valid: true, total: 200000 }));
  fireEvent.change(screen.getByDisplayValue('+998 90 000 00 00'), { target: { name: 'phone', value: '+998 90' } });
  await act(async () => { fireEvent.submit(continueButton().closest('form')); });
  expect(onNavigate).not.toHaveBeenCalled();
  expect(screen.getByText(/To'ldiring: Telefon raqami, Tuman, Manzil/)).toBeInTheDocument();
  expect(m.toast.warning).toHaveBeenCalled();
});

test('missingCheckoutFields', () => {
  const ok = { fullName: 'A', phone: '+998 90 111 22 33' };
  expect(missingCheckoutFields({ ...ok, courier: "O'zi olib ketish" })).toEqual([]);
  expect(missingCheckoutFields({ fullName: '  ', phone: '+998 ', courier: '' })).toEqual(['Ism', 'Telefon raqami', 'Yetkazib berish usuli']);
  expect(missingCheckoutFields({ ...ok, courier: 'Yandex', yandexDistrict: 'Chilonzor', yandexAddress: ' ' })).toEqual(['Manzil']);
  expect(missingCheckoutFields({ ...ok, courier: 'BTS', btsAddress: '' })).toEqual(['Manzil']);
  expect(missingCheckoutFields({ ...ok, courier: 'UzPost', pickupPoint: null })).toEqual(['Olib ketish punkti']);
  expect(missingCheckoutFields({ ...ok, courier: 'UzPost', pickupPoint: point })).toEqual([]);
});

test('signed-in customer: bonus figures from the server; the toggle re-prices', async () => {
  const onNavigate = renderCheckout(member);
  await act(async () => {});
  await answer(q({ account: 'user', bonus: bonus({ balance: 50, pointValue: 500, available: 40 }) }));
  expect(screen.getAllByText(formatPrice(20000), { exact: false }).length).toBeGreaterThan(0);
  choose('checkout.chooseCourier', "O'zi olib ketish");
  await settle();
  await answer(q({ account: 'user', delivery: { courier: "O'zi olib ketish", fee: 0, shippingPaymentType: 'prepaid' }, bonus: bonus({ balance: 50, pointValue: 500, available: 40 }), valid: true, total: 200000 }));
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByTestId('checkout-total')).toHaveTextContent(CALCULATING_LABEL);
  expect(continueButton()).toBeDisabled();
  await settle();
  expect(m.calls.at(-1).req).toMatchObject({ account: 'user', useBonusPoints: true });
  await answer(q({ account: 'user', delivery: { courier: "O'zi olib ketish", fee: 0, shippingPaymentType: 'prepaid' }, bonus: bonus({ balance: 50, pointValue: 500, available: 40, used: 40, discount: 20000 }), valid: true, total: 180000 }));
  expect(screen.getByTestId('checkout-total')).toHaveTextContent(formatPrice(180000));
  await act(async () => { fireEvent.click(continueButton()); });
  expect(onNavigate).toHaveBeenCalledWith('payment', { checkoutData: expect.objectContaining({ useBonusPoints: true, bonusPointsUsed: 40, bonusDiscount: 20000, total: 180000, quotedTotal: 180000 }) });
});

test('a burst of bonus toggles: the checkbox stays, one request after the burst, the last choice is priced', async () => {
  renderCheckout(member);
  await act(async () => {});
  await answer(q({ account: 'user', bonus: bonus({ balance: 50, pointValue: 500, available: 40 }) }));
  for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole('checkbox'));   // on, off, on, off, on
  expect(screen.getByRole('checkbox')).toBeChecked();
  expect(screen.getByTestId('checkout-total')).toHaveTextContent(CALCULATING_LABEL);
  const before = m.calls.length;
  await settle();
  expect(m.calls.length - before).toBeLessThanOrEqual(1);
  expect(m.calls.at(-1).req.useBonusPoints).toBe(true);
});

test('a quote error: shown with a retry, and no way forward', async () => {
  renderCheckout();
  await act(async () => {});
  await act(async () => { m.calls[0].reject(Object.assign(new Error('Tarmoq xatosi'), { code: 'NETWORK' })); });
  expect(screen.getByRole('alert')).toHaveTextContent("Summani hisoblab bo'lmadi: Tarmoq xatosi");
  expect(continueButton()).toBeDisabled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Qayta urinish' })); });
  await settle();
  expect(m.calls.length).toBe(2);
});

test('a new phone is saved for the customer this page shows', async () => {
  const { usersAPI } = await import('../services/api');
  renderCheckout({ ...member, phone: '' });
  await act(async () => {});
  await answer(q({ account: 'user' }));
  choose('checkout.chooseCourier', "O'zi olib ketish");
  await settle();
  await answer(q({ account: 'user', delivery: { courier: "O'zi olib ketish", fee: 0 }, valid: true, total: 200000 }));
  fireEvent.change(document.querySelector('input[name="phone"]'), { target: { name: 'phone', value: '+998 90 111 22 33' } });
  await act(async () => { fireEvent.click(continueButton()); });
  expect(usersAPI.updateSelf).toHaveBeenCalledWith({ phone: '+998901112233' }, { customerId: 'u1' });
});
