// Dashboard / «Tahlil» numbers (admin launch review 2026-11-30)
import { describe, expect, test, vi } from 'vitest';
import { calculateAnalytics, tashkentPeriods } from '../utils/analytics';
import { fetchAllRows } from '../services/api';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

// 2026-12-02 (Wednesday) 10:00 in Tashkent
const NOW = new Date('2026-12-02T05:00:00Z');
const o = (createdAt, total, status = 'delivered', extra = {}) => ({
  createdAt, fulfilled_at: status === 'delivered' ? createdAt : null,
  total, status, userId: 'u1', items: [], ...extra
});

describe('Tashkent periods', () => {
  test('day / Monday week / month in Tashkent, whatever the computer zone', () => {
    const p = tashkentPeriods(NOW);
    expect(p.today.toISOString()).toBe('2026-12-01T19:00:00.000Z');      // 02.12 00:00 Tashkent
    expect(p.week.toISOString()).toBe('2026-11-29T19:00:00.000Z');       // Monday 30.11
    expect(p.month.toISOString()).toBe('2026-11-30T19:00:00.000Z');      // 01.12
    expect(p.lastMonth.toISOString()).toBe('2026-10-31T19:00:00.000Z');  // 01.11
  });
});

describe('calculateAnalytics', () => {
  const orders = [
    o('2026-11-30T18:30:00Z', 300),            // 30.11 23:30 Tashkent — last day of November
    o('2026-11-30T19:10:00Z', 100),            // 01.12 00:10 Tashkent — December
    o('2026-12-02T03:00:00Z', 50),             // today
    o('2026-11-29T20:00:00Z', 7, 'refunded'),
    o('2026-12-02T03:00:00Z', 9, 'pending'),
    o('2026-12-01T03:00:00Z', 20, 'completed', { userId: null, payment_method: 'cash' })   // POS sale, no customer
  ];
  const a = calculateAnalytics(orders, [], [], { now: NOW });
  test('the last day of the previous month counts in its growth base', () => {
    expect(a.monthRevenue).toBe(170);
    expect(a.revenueGrowth).toBeCloseTo(((170 - 300) / 300) * 100, 6);
  });
  test('week starts on Monday; today is the Tashkent day; refunded / pending never count; POS counts', () => {
    expect(a.todayRevenue).toBe(50);
    expect(a.weekRevenue).toBe(470);
    expect(a.totalRevenue).toBe(470);
    expect(a.pendingRevenue).toBe(9);
  });
  test('stock: variants counted, «kam qoldi» excludes «tugagan», threshold given', () => {
    const products = [
      { id: 'a', stock: 0, variants: [{ stock: 4 }, { stock: 3 }] },   // 7 — low
      { id: 'b', stock: 0, variants: [{ stock: 0 }] },                 // out
      { id: 'c', stock: 50 },
      { id: 'd', stock: 0 }                                            // out
    ];
    const s = calculateAnalytics([], [], products, { now: NOW, lowStockThreshold: 10 });
    expect([s.lowStockProducts, s.outOfStockProducts]).toEqual([2, 2]);
  });
  test('unknown product name is Uzbek', () => {
    const r = calculateAnalytics([o('2026-12-02T03:00:00Z', 1, 'delivered', { items: [{ productId: 'zz', quantity: 1, price: 1 }] })], [], [], { now: NOW });
    expect(r.topProducts[0].name).toBe("Noma'lum mahsulot");
  });
});

test('7-day chart uses Tashkent days', () => {
  const { chartData: d } = calculateAnalytics([o('2026-11-30T19:10:00Z', 100), o('2026-11-30T18:30:00Z', 300)], [], [], { now: NOW });
  expect(d.map(x => x.date)).toEqual(['26.11', '27.11', '28.11', '29.11', '30.11', '01.12', '02.12']);
  expect(d[4]).toMatchObject({ date: '30.11', revenue: 300 });
  expect(d[5]).toMatchObject({ date: '01.12', revenue: 100 });
});

test('settles sales on the recorded payment day and subtracts old refunds in the refund period', () => {
  const orders = [
    o('2026-11-30T18:55:00Z', 90, 'approved', {
      id: 'today', fulfilled_at: '2026-12-02T01:00:00Z', delivery_fee: 10, bonus_reservation: 'spent'
    }),
    o('2026-11-27T10:00:00Z', 100, 'refunded', {
      id: 'old', userId: 'u2', fulfilled_at: '2026-11-30T18:50:00Z',
      refunded_at: '2026-12-02T02:00:00Z', delivery_fee: 9, shipping_payment_type: 'postpaid'
    }),
    o('2026-12-01T12:00:00Z', 40, 'pending', { id: 'pending', userId: 'u3', bonus_reservation: 'held' }),
    o('2026-12-01T12:00:00Z', 20, 'approved', { id: 'legacy', userId: 'u1' }),
    o('2026-12-01T12:00:00Z', 5, 'approved', { id: 'unknown', userId: 'u1' })
  ];
  const approvals = [{ order_id: 'legacy', at: '2026-12-01T13:00:00Z' }];
  const bonusHistory = [
    { order_id: 'today', kind: 'bonus_reserved', created_at: '2026-11-30T18:55:00Z', amount: 15 },
    { order_id: 'today', kind: 'earned', created_at: '2026-12-02T01:00:00Z', amount: 2 },
    { order_id: 'pending', kind: 'bonus_reserved', created_at: '2026-12-01T12:00:00Z', amount: 50 }
  ];
  const stats = calculateAnalytics(orders, [], [], { now: NOW, approvals, bonusHistory });
  expect(stats.monthTotals).toMatchObject({ goods: 100, shipping: 10, refunds: 100, spent: 15, earned: 2, orders: 2, revenue: 10 });
  expect(stats.lastMonthRevenue).toBe(100);
  expect(stats.todayRevenue).toBe(-10);
  expect(stats.chartData.at(-1)).toMatchObject({ date: '02.12', revenue: -10, orders: 1 });
  expect(stats.conversionRate).toBeCloseTo(200 / 3);
  expect(stats.missingPaymentDates).toBe(1);
});

test('fetchAllRows reads every page (PostgREST returns at most 1000 rows)', async () => {
  const all = Array.from({ length: 2500 }, (_, i) => ({ id: i }));
  const ranges = [];
  const rows = await fetchAllRows(() => ({ range: async (a, b) => { ranges.push([a, b]); return { data: all.slice(a, b + 1), error: null }; } }));
  expect(rows).toHaveLength(2500);
  expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  await expect(fetchAllRows(() => ({ range: async () => ({ data: null, error: new Error('x') }) }))).rejects.toThrow('x');
});
