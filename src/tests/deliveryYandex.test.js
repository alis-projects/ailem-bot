// Yandex delivery is paid to Yandex separately at the actual price: never part
// of the order total, never called free.
import { describe, expect, test } from 'vitest';
import { priceOrder } from '../lib/orderPricing';
import { isYandexDelivery, YANDEX_FEE_LABEL, YANDEX_PAID_SEPARATELY } from '../utils/deliveryCharge';
import { deliveryInfo } from '../utils/orderCard';

const P = 'a14b1f49-dcdf-4061-b73f-efd0beddc017';
const products = [{ id: P, price: 100000, stock: 50, weight: 3, variants: [], visible: true }];
const rates = [
  { courier: 'Yandex', state: 'Tashkent', first_kg: 25000, additional_kg: 5000, payment_type: 'prepaid' },
  { courier: 'UzPost', state: 'Samarqand', first_kg: 21000, additional_kg: 3000, payment_type: 'prepaid' }
];
const price = (delivery, extra = {}) => priceOrder({ lines: [{ productId: P, quantity: 2 }], products, shippingRates: rates, delivery, bonusBalance: 0, ...extra });

describe('server pricing', () => {
  test('Yandex: fee 0, postpaid, total = subtotal — even with a Yandex rate in shipping_rates', () => {
    expect(price({ courier: 'Yandex' })).toMatchObject({ subtotal: 200000, deliveryFee: 0, shippingPaymentType: 'postpaid', total: 200000 });
  });
  test('Yandex with bonus: only the bonus changes the total', () => {
    expect(price({ courier: 'Yandex' }, { useBonusPoints: true, bonusBalance: 10000 })).toMatchObject({ deliveryFee: 0, bonusDiscount: 10000, total: 190000 });
  });
  test('other couriers keep their rules (self-pickup 0, BTS 0, pickup point by weight)', () => {
    expect(price({ courier: "O'zi olib ketish" })).toMatchObject({ deliveryFee: 0, total: 200000 });
    expect(price({ courier: 'BTS' })).toMatchObject({ deliveryFee: 0, total: 200000 });
    // 6 kg: 21000 + 5 × 3000
    expect(price({ courier: 'UzPost', state: 'Samarqand' })).toMatchObject({ deliveryFee: 36000, shippingPaymentType: 'prepaid', total: 236000 });
  });
});

describe('labels', () => {
  test('Yandex is recognised from the courier, the checkout courier or the order type', () => {
    expect(isYandexDelivery('Yandex')).toBe(true);
    expect(isYandexDelivery({ deliveryInfo: { type: 'home_delivery' } })).toBe(true);
    expect(isYandexDelivery({ courier: { name: 'Yandex' } })).toBe(true);
    expect(isYandexDelivery({ courier: 'BTS', deliveryInfo: { type: 'bts_delivery' } })).toBe(false);
    expect(isYandexDelivery("O'zi olib ketish")).toBe(false);
  });
  test('texts: separate payment at the actual price, never «Bepul»', () => {
    expect(YANDEX_FEE_LABEL).toBe("Alohida to'lanadi");
    expect(YANDEX_PAID_SEPARATELY).toMatch(/haqiqiy narx/);
    expect(YANDEX_PAID_SEPARATELY).toMatch(/alohida to'lanadi/);
    expect(`${YANDEX_FEE_LABEL} ${YANDEX_PAID_SEPARATELY}`).not.toMatch(/Bepul/i);
  });
  test('admin order card: Yandex note; BTS note unchanged', () => {
    expect(deliveryInfo({ shipping_payment_type: 'postpaid', deliveryInfo: { type: 'home_delivery', district: 'Chilonzor', address: 'X' } }))
      .toMatchObject({ postpaid: true, postpaidNote: "Yetkazib berish Yandex'ga haqiqiy narx bo'yicha alohida to'lanadi" });
    expect(deliveryInfo({ shipping_payment_type: 'postpaid', deliveryInfo: { type: 'bts_delivery', address: 'X' } }).postpaidNote)
      .toBe("Yetkazib berish narxi qabul qilishda to'lanadi (BTS)");
  });
});

import { isBtsDelivery, deliveryFeeLabel, deliveryFeeNote, BTS_FEE_LABEL, DELIVERY_NOT_CHOSEN_LABEL } from '../utils/deliveryCharge';

describe('agreed labels for the «Yetkazib berish» line', () => {
  test('Yandex → separately at the actual price; BTS → on receipt; others → price', () => {
    expect(deliveryFeeLabel('Yandex')).toBe("Alohida to'lanadi");
    expect(deliveryFeeLabel('BTS')).toBe(BTS_FEE_LABEL);
    expect(deliveryFeeLabel({ deliveryInfo: { type: 'bts_delivery' } })).toBe("Qabul qilishda to'lanadi");
    expect(deliveryFeeLabel('UzPost')).toBeNull();
    expect(deliveryFeeLabel("O'zi olib ketish")).toBeNull();
    expect(deliveryFeeNote('BTS')).toMatch(/qabul qilishda to'lanadi/);
    expect(deliveryFeeNote('UzPost')).toBeNull();
    expect(isBtsDelivery({ courier: { name: 'BTS' } })).toBe(true);
  });
  test('no label says «Bepul»; nothing chosen → «Usul tanlanmagan»', () => {
    const all = [deliveryFeeLabel('Yandex'), deliveryFeeLabel('BTS'), deliveryFeeNote('Yandex'), deliveryFeeNote('BTS'), DELIVERY_NOT_CHOSEN_LABEL].join(' ');
    expect(all).not.toMatch(/Bepul/i);
    expect(DELIVERY_NOT_CHOSEN_LABEL).toBe('Usul tanlanmagan');
  });
  test('BTS stays out of the total (Payme amount = total)', () => {
    expect(price({ courier: 'BTS' })).toMatchObject({ deliveryFee: 0, shippingPaymentType: 'postpaid', total: 200000 });
  });
});
