// @vitest-environment node
// Cart quote (refactor plan stage 4, PR A): quoteCart reports every problem
// per line; priceOrder throws the first. Both share the same steps, so for a
// valid cart the totals are equal. POST /api/cart/quote is read-only.
import { describe, expect, test } from 'vitest';
import { priceOrder, quoteCart, PricingError, SELF_PICKUP_COURIER } from '../lib/orderPricing';

const P1 = '00000000-0000-4000-8000-000000000001';
const P2 = '00000000-0000-4000-8000-000000000002';
const P3 = '00000000-0000-4000-8000-000000000003';
const P4 = '00000000-0000-4000-8000-000000000004';

const products = [
  { id: P1, name: 'Choyshab', price: 100000, visible: true, variants: [], volume_pricing: null, weight: 1.2, image: 'p1.jpg', stock: 50 },
  {
    id: P2, name: 'Sochiq', price: 50000, visible: true, weight: 0.4, image: 'p2.jpg', volume_pricing: null,
    variants: [
      { variant_id: 'v-oq-katta', color: 'Oq', size: 'Katta', price: 70000, stock: 5, weight: 0.8 },
      { variant_id: 'v-oq-kichik', color: 'Oq', size: 'Kichik', price: null, stock: 3 }
    ]
  },
  { id: P3, name: 'Yashirin', price: 10000, visible: false, variants: [] },
  // tier without max_qty (report scenario 9)
  { id: P4, name: 'Yostiq', price: 40000, visible: true, variants: [], weight: 0.5, stock: 100, volume_pricing: [{ min_qty: 1, max_qty: 4, price: 40000 }, { min_qty: 5, price: 35000 }] }
];
const rates = [
  { courier: 'UzPost', state: 'Samarqand viloyat', first_kg: 15000, additional_kg: 3000, payment_type: 'prepaid' },
  { courier: 'EMU', state: 'Samarqand viloyat', first_kg: 20000, additional_kg: 5000, payment_type: 'postpaid' }
];
const UZPOST = { courier: 'UzPost', state: 'Samarqand viloyat' };
const base = (over = {}) => ({ products, shippingRates: rates, bonusConfig: null, bonusBalance: 0, delivery: { courier: SELF_PICKUP_COURIER }, ...over });
const thrown = (fn) => { try { fn(); } catch (e) { if (e instanceof PricingError) return e; throw e; } return null; };

// For every input: a valid quote has priceOrder's total; an invalid one
// reports first exactly the error priceOrder throws.
function expectSameRules(input) {
  const q = quoteCart(input);
  const e = thrown(() => priceOrder(input));
  if (e) {
    expect(q.valid).toBe(false);
    expect(q.total).toBeNull();
    expect(q.problems[0]).toEqual({ code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) });
  } else {
    const o = priceOrder(input);
    expect(q.valid).toBe(true);
    expect(q.problems).toEqual([]);
    expect(q.total).toBe(o.total);
    expect(q.subtotal).toBe(o.subtotal);
    expect(q.bonus.discount).toBe(o.bonusDiscount);
    expect(q.bonus.used).toBe(o.bonusPointsUsed);
    expect(q.delivery).toEqual({ courier: input.delivery.courier, fee: o.deliveryFee, shippingPaymentType: o.shippingPaymentType });
    expect(q.lines.map(l => l.price)).toEqual(o.items.map(i => i.price));
  }
  return q;
}

describe('quoteCart: the 11 scenarios of PRICING-DIVERGENCE.md', () => {
  test('1. plain product, UzPost: goods + fee', () => {
    const q = expectSameRules(base({ lines: [{ productId: P1, quantity: 2 }], delivery: UZPOST }));
    // 2.4 kg -> 15000 + 2 * 3000
    expect(q).toMatchObject({ subtotal: 200000, total: 221000, delivery: { fee: 21000 } });
  });

  test('2. bonus pointValue 500: discount = points x 500, at most 20% of the goods', () => {
    const q = expectSameRules(base({ lines: [{ productId: P1, quantity: 1 }], bonusConfig: { pointValue: 500 }, bonusBalance: 1000, useBonusPoints: true }));
    expect(q.bonus).toEqual({ balance: 1000, pointValue: 500, maxPoints: 40, available: 40, used: 40, discount: 20000 });
    expect(q.total).toBe(80000);
  });

  test('2b. pointValue 1 (production): discount = points', () => {
    const q = expectSameRules(base({ lines: [{ productId: P1, quantity: 1 }], bonusConfig: { pointValue: 1 }, bonusBalance: 15000, useBonusPoints: true }));
    expect(q.bonus).toMatchObject({ used: 15000, discount: 15000 });
    expect(q.total).toBe(85000);
  });

  test('3. the balance comes from the server, not from a cached one', () => {
    const fresh = expectSameRules(base({ lines: [{ productId: P1, quantity: 1 }], bonusBalance: 3000, useBonusPoints: true }));
    expect(fresh.bonus.used).toBe(3000);
  });

  test('4. a missing balance is 0, never NaN', () => {
    for (const bonusBalance of [undefined, null, 'abc', -5]) {
      const q = expectSameRules(base({ lines: [{ productId: P1, quantity: 1 }], bonusBalance, useBonusPoints: true }));
      expect(q.total).toBe(100000);
      expect(q.bonus.balance).toBe(0);
    }
  });

  test('5. the live price counts (a cart snapshot is never used)', () => {
    const live = products.map(p => (p.id === P1 ? { ...p, price: 130000 } : p));
    expect(expectSameRules(base({ products: live, lines: [{ productId: P1, quantity: 1, price: 110000 }] })).total).toBe(130000);
  });

  test('6. a deleted variant: the line is reported, the others are still priced', () => {
    const q = expectSameRules(base({ lines: [{ productId: P1, quantity: 1 }, { productId: P2, variantId: 'v-deleted', quantity: 1 }] }));
    expect(q.lines[1]).toMatchObject({ index: 1, productId: P2, status: 'variant_unavailable', code: 'VARIANT_UNAVAILABLE' });
    expect(q.lines[0]).toMatchObject({ status: 'ok', lineTotal: 100000 });
    expect(q.subtotal).toBe(100000);
  });

  test('7. colour with a trailing space matches the variant', () => {
    const q = expectSameRules(base({ lines: [{ productId: P2, color: 'Oq ', size: ' katta', quantity: 1 }] }));
    expect(q.lines[0]).toMatchObject({ status: 'ok', price: 70000, color: 'Oq', size: 'Katta' });
  });

  test('8. a quantity over stock: out_of_stock with requested and available', () => {
    const q = expectSameRules(base({ lines: [{ productId: P2, variantId: 'v-oq-katta', quantity: 7 }] }));
    expect(q.lines[0]).toMatchObject({ status: 'out_of_stock', requested: 7, available: 5, price: 70000 });
    expect(q.problems[0].code).toBe('OUT_OF_STOCK');
  });

  test('9. saved tiers without max_qty do not affect either calculation', () => {
    const quote = expectSameRules(base({ lines: [{ productId: P4, quantity: 6 }] }));
    expect(quote.lines[0]).toMatchObject({ price: 40000, lineTotal: 240000 });
  });

  test('10. a fractional quantity: bad_quantity, not priced', () => {
    const q = expectSameRules(base({ lines: [{ productId: P1, quantity: 2.5 }] }));
    expect(q.lines[0]).toMatchObject({ status: 'bad_quantity', code: 'BAD_QUANTITY' });
    expect(quoteCart(base({ lines: [{ productId: P1, quantity: { a: 1 } }] })).lines[0].quantity).toBeNull();
    expect(q.subtotal).toBe(0);
  });

  test('11. self-pickup: no fee', () => {
    expect(expectSameRules(base({ lines: [{ productId: P1, quantity: 1 }] })).total).toBe(100000);
  });
});

describe('quoteCart: rules shared with priceOrder', () => {
  test('one variant on several lines: stock is checked on the summed quantity', () => {
    // 3 + 3 of "Oq / Katta" (stock 5), once by id and once by colour/size (old cart line)
    const q = expectSameRules(base({ lines: [
      { productId: P2, variantId: 'v-oq-katta', quantity: 3 },
      { productId: P1, quantity: 1 },
      { productId: P2, color: 'oq', size: 'KATTA', quantity: 3 }
    ] }));
    expect(q.lines[0]).toMatchObject({ status: 'out_of_stock', requested: 6, available: 5 });
    expect(q.lines[2]).toMatchObject({ status: 'out_of_stock', requested: 6, available: 5 });
    expect(q.lines[1].status).toBe('ok');
    expect(q.problems).toHaveLength(1);
    expect(q.problems[0].details.items).toEqual([{ productId: P2, name: 'Sochiq', variantId: 'v-oq-katta', color: 'Oq', size: 'Katta', requested: 6, available: 5 }]);
    // within stock together: valid
    expectSameRules(base({ lines: [{ productId: P2, variantId: 'v-oq-katta', quantity: 2 }, { productId: P2, color: 'Oq', size: 'Katta', quantity: 3 }] }));
  });

  test('no delivery chosen: goods and lines are shown, no amount to pay', () => {
    const q = quoteCart(base({ lines: [{ productId: P1, quantity: 2 }], delivery: null }));
    expect(q).toMatchObject({ subtotal: 200000, delivery: null, problems: [], valid: false, total: null });
  });

  test('a hidden product reports only the index and the id the buyer sent', () => {
    const q = expectSameRules(base({ lines: [{ productId: P3, quantity: 1 }] }));
    expect(q.lines[0]).toEqual({ index: 0, productId: P3, quantity: 1, status: 'unavailable', code: 'PRODUCT_UNAVAILABLE', message: q.problems[0].message });
  });

  test('every problem is listed, in the order priceOrder would meet them', () => {
    const q = expectSameRules(base({ lines: [
      { productId: P3, quantity: 1 }, { productId: P1, quantity: 0 }, { productId: P2, variantId: 'v-oq-kichik', quantity: 9 }
    ], delivery: { courier: 'UzPost', state: 'Andijon viloyat' } }));
    expect(q.problems.map(p => p.code)).toEqual(['PRODUCT_UNAVAILABLE', 'BAD_QUANTITY', 'OUT_OF_STOCK', 'DELIVERY_RATE_UNAVAILABLE']);
  });

  test('delivery: postpaid rate not in the total; missing region refused', () => {
    const q = expectSameRules(base({ lines: [{ productId: P1, quantity: 1 }], delivery: { courier: 'EMU', state: 'Samarqand viloyat' } }));
    expect(q.delivery).toMatchObject({ shippingPaymentType: 'postpaid' });
    expect(q.total).toBe(100000);
    for (const courier of ['Yandex', 'BTS']) expect(expectSameRules(base({ lines: [{ productId: P1, quantity: 1 }], delivery: { courier } })).total).toBe(100000);
    expectSameRules(base({ lines: [{ productId: P1, quantity: 1 }], delivery: { courier: 'UzPost' } }));
  });

  test('a delivery problem found while resolving the choice makes the quote invalid', () => {
    const q = quoteCart(base({ lines: [{ productId: P1, quantity: 1 }], delivery: { courier: 'UzPost' }, deliveryError: new PricingError('BAD_DELIVERY', 'Olib ketish punkti mavjud emas') }));
    expect(q).toMatchObject({ valid: false, total: null, delivery: { courier: 'UzPost', code: 'BAD_DELIVERY' } });
  });

  test('an empty cart is a quote with no amount; too many lines is refused', () => {
    expect(quoteCart(base({ lines: [] }))).toMatchObject({ lines: [], subtotal: 0, valid: false, total: null, problems: [{ code: 'EMPTY_CART' }] });
    expect(thrown(() => quoteCart(base({ lines: Array.from({ length: 51 }, () => ({ productId: P1, quantity: 1 })) })))?.code).toBe('TOO_MANY_LINES');
  });

  test('many random carts: equal totals or the same first problem', () => {
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const choices = [
      () => ({ productId: P1, quantity: 1 + rnd(30) }),
      () => ({ productId: P2, variantId: 'v-oq-katta', quantity: 1 + rnd(4) }),
      () => ({ productId: P2, color: 'Oq', size: 'Kichik', quantity: 1 + rnd(4) }),
      () => ({ productId: P4, quantity: 1 + rnd(8) }),
      () => ({ productId: P3, quantity: 1 }),
      () => ({ productId: P1, quantity: rnd(3) === 0 ? 1.5 : 2 })
    ];
    const deliveries = [{ courier: SELF_PICKUP_COURIER }, UZPOST, { courier: 'EMU', state: 'Samarqand viloyat' }, { courier: 'Yandex' }];
    for (let i = 0; i < 300; i++) {
      const lines = Array.from({ length: 1 + rnd(4) }, () => choices[rnd(choices.length)]());
      expectSameRules(base({
        lines, delivery: deliveries[rnd(deliveries.length)],
        bonusConfig: { pointValue: [1, 500, 1000][rnd(3)] }, bonusBalance: rnd(50000), useBonusPoints: rnd(2) === 1
      }));
    }
  });
});
