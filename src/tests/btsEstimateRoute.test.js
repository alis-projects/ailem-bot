// @vitest-environment node
// /api/delivery/bts: weight from the live catalog, estimate from BTS (mocked); failure → 503, never 0.
import { beforeEach, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ products: [], estimate: vi.fn(), regions: vi.fn(), cities: vi.fn() }));
vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({ from: () => ({ select: () => ({ in: async () => ({ data: m.products, error: null }) }) }) })
}));
vi.mock('../lib/btsClient', async (orig) => {
  const actual = await orig();
  return { ...actual, btsClient: () => ({ estimate: m.estimate, regions: m.regions, cities: m.cities }) };
});
import { GET, POST } from '../../app/api/delivery/bts/route';
import { BtsUnavailable } from '../lib/btsClient';

const P = 'a14b1f49-dcdf-4061-b73f-efd0beddc017';
let n = 0;
const post = async (body) => {
  const res = await POST(new Request('http://localhost/api/delivery/bts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.9.0.${++n % 250}` }, body: JSON.stringify(body) }));
  return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
};

beforeEach(() => {
  m.products = [{ id: P, price: 100000, stock: 10, weight: 1.5, variants: [], visible: true }];
  m.estimate.mockReset(); m.regions.mockReset(); m.cities.mockReset();
});

test('weight from the catalog (2 × 1.5 kg), estimate returned as approximate UZS', async () => {
  m.estimate.mockResolvedValue({ branch: 76000, courier: 83000 });
  const r = await post({ items: [{ productId: P, quantity: 2, weight: 0.01 }], receiverCityCode: '1001' });
  expect(r.status).toBe(200);
  expect(r.cache).toBe('no-store');
  expect(r.body).toEqual({ estimate: { branch: 76000, courier: 83000, weightKg: 3, currency: 'UZS', approximate: true } });
  expect(m.estimate).toHaveBeenCalledWith({ receiverCityCode: '1001', weightKg: 3 });
});

test('BTS unavailable → 503 with the message, no price', async () => {
  m.estimate.mockRejectedValue(new BtsUnavailable('network', 'timeout'));
  const r = await post({ items: [{ productId: P, quantity: 1 }], receiverCityCode: '1001' });
  expect(r.status).toBe(503);
  expect(r.body).toEqual({ error: 'BTS_UNAVAILABLE', message: "BTS narxini hozir hisoblab bo'lmadi. Yetkazib berish narxi qabul qilishda to'lanadi" });
});

test('bad city / empty cart refused before calling BTS', async () => {
  expect((await post({ items: [{ productId: P, quantity: 1 }], receiverCityCode: '../x' })).status).toBe(400);
  expect((await post({ items: [], receiverCityCode: '1001' })).status).toBe(400);
  expect(m.estimate).not.toHaveBeenCalled();
});

test('directory: regions / cities; BTS down → 503', async () => {
  m.regions.mockResolvedValue([{ code: '10', name: 'Samarqand viloyati' }]);
  let res = await GET(new Request('http://localhost/api/delivery/bts', { headers: { 'x-forwarded-for': '10.9.1.1' } }));
  expect(await res.json()).toEqual({ regions: [{ code: '10', name: 'Samarqand viloyati' }] });
  m.cities.mockRejectedValue(new BtsUnavailable('auth'));
  res = await GET(new Request('http://localhost/api/delivery/bts?regionCode=99', { headers: { 'x-forwarded-for': '10.9.1.2' } }));
  expect(res.status).toBe(503);
});
