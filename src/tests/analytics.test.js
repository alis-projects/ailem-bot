// Dashboard / «Tahlil» numbers (admin launch review 2026-11-30)
import { describe, expect, test, vi } from 'vitest';
import { calculateAnalytics, getRevenueChartData, tashkentPeriods, productStock } from '../utils/analytics';
import { fetchAllRows } from '../services/api';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

// 2026-12-02 (Wednesday) 10:00 in Tashkent
const NOW = new Date('2026-12-02T05:00:00Z');
const o = (createdAt, total, status = 'delivered', extra = {}) => ({ createdAt, total, status, userId: 'u1', items: [], ...extra });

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
    o('2026-12-01T03:00:00Z', 20, 'completed', { userId: null })   // POS sale, no customer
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
    expect(productStock(products[0])).toBe(7);
    const s = calculateAnalytics([], [], products, { now: NOW, lowStockThreshold: 10 });
    expect([s.lowStockProducts, s.outOfStockProducts]).toEqual([1, 2]);
  });
  test('unknown product name is Uzbek', () => {
    const r = calculateAnalytics([o('2026-12-02T03:00:00Z', 1, 'delivered', { items: [{ productId: 'zz', quantity: 1, price: 1 }] })], [], [], { now: NOW });
    expect(r.topProducts[0].name).toBe("Noma'lum mahsulot");
  });
});

test('7-day chart uses Tashkent days', () => {
  const d = getRevenueChartData([o('2026-11-30T19:10:00Z', 100), o('2026-11-30T18:30:00Z', 300)], { now: NOW });
  expect(d.map(x => x.date)).toEqual(['26.11', '27.11', '28.11', '29.11', '30.11', '01.12', '02.12']);
  expect(d[4]).toMatchObject({ date: '30.11', revenue: 300 });
  expect(d[5]).toMatchObject({ date: '01.12', revenue: 100 });
});

test('fetchAllRows reads every page (PostgREST returns at most 1000 rows)', async () => {
  const all = Array.from({ length: 2500 }, (_, i) => ({ id: i }));
  const ranges = [];
  const rows = await fetchAllRows(() => ({ range: async (a, b) => { ranges.push([a, b]); return { data: all.slice(a, b + 1), error: null }; } }));
  expect(rows).toHaveLength(2500);
  expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  await expect(fetchAllRows(() => ({ range: async () => ({ data: null, error: new Error('x') }) }))).rejects.toThrow('x');
});
