// @vitest-environment node
import { afterEach, expect, test, vi } from 'vitest';
import { publicRead } from '../lib/http/publicRead';
import { cachePublicRead } from '../lib/publicReadCache';
import { readPublicSettings } from '../lib/publicStorefront';

vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: () => ({}) }));

const request = new Request('http://localhost/');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('public reads share a request and expire without extending the HTTP cache lifetime', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const load = vi.fn().mockResolvedValueOnce({ visible: true }).mockResolvedValueOnce(null);
  const get = publicRead('test-cache', cachePublicRead(load));
  const [first, second] = await Promise.all([get(request), get(request)]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(await first.json()).toEqual(await second.json());
  expect(first.headers.get('Cache-Control')).toBe('public, max-age=30, s-maxage=30');

  vi.setSystemTime(20_000);
  expect((await get(request)).headers.get('Cache-Control')).toBe('public, max-age=10, s-maxage=10');
  expect(load).toHaveBeenCalledTimes(1);

  vi.setSystemTime(30_000);
  const hidden = await get(request);
  expect(hidden.status).toBe(404);
  expect(hidden.headers.get('Cache-Control')).toBe('no-store');
  expect(load).toHaveBeenCalledTimes(2);
});

test('a failed public refresh returns no-store and the next request can retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = vi.fn().mockRejectedValueOnce(new Error('temporary')).mockResolvedValueOnce({ categories: [] });
  const get = publicRead('test-failed-refresh', cachePublicRead(load));
  const failed = await get(request);
  expect(failed.status).toBe(503);
  expect(failed.headers.get('Cache-Control')).toBe('no-store');
  expect(await failed.json()).toEqual({ error: 'UNAVAILABLE' });
  expect(await (await get(request)).json()).toEqual({ categories: [] });
  expect(load).toHaveBeenCalledTimes(2);
});

test('the per-IP limit counts database reads but allows cached responses from a shared IP', async () => {
  const load = vi.fn(async (_supabase, key) => ({ key }));
  const get = publicRead('test-shared-ip', cachePublicRead(load), ({ key }) => key);
  for (let key = 0; key < 120; key++) {
    expect((await get(request, { key })).status).toBe(200);
  }
  const uncached = await get(request, { key: 'uncached' });
  expect(uncached.status).toBe(429);
  expect(uncached.headers.get('Cache-Control')).toBe('no-store');
  expect((await get(request, { key: 0 })).status).toBe(200);
  expect(load).toHaveBeenCalledTimes(120);
});

test('public settings preserve a zero purchase bonus and exclude disabled and internal settings', async () => {
  const row = {
    banners: [
      { enabled: true, title: 'Sale', subtitle: '', imageUrl: 'https://example.test/banner', internal: 'hidden' },
      { enabled: true, title: 'Collection', subtitle: 'New items', buttonLabel: ' Shop ', buttonUrl: '/shop?category=Choyshablar' },
      { enabled: true, title: 'Unsafe link', buttonLabel: 'Open', buttonUrl: 'javascript:alert(1)' },
      { enabled: true, title: 'Default link', buttonLabel: 'Browse' },
      { enabled: false, title: 'Draft' }
    ],
    sale_timer: { enabled: true, endDate: '2026-12-31T23:59:59', internal: 'hidden' },
    bonus_config: { purchaseBonus: 0, referralCommission: 3, pointValue: 1 },
    inventory: { low_stock_threshold: 10 }
  };
  const supabase = { from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) })
  }) };
  expect(await readPublicSettings(supabase)).toEqual({
    banners: [
      { enabled: true, title: 'Sale', subtitle: '', imageUrl: 'https://example.test/banner' },
      { enabled: true, title: 'Collection', subtitle: 'New items', imageUrl: null, buttonLabel: 'Shop', buttonUrl: '/shop?category=Choyshablar' },
      { enabled: true, title: 'Unsafe link', subtitle: '', imageUrl: null },
      { enabled: true, title: 'Default link', subtitle: '', imageUrl: null, buttonLabel: 'Browse', buttonUrl: '/shop' }
    ],
    saleTimer: { enabled: true, endDate: '2026-12-31T23:59:59' },
    purchaseBonusPercent: 0
  });
});
