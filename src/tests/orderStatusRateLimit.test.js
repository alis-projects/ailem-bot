// @vitest-environment node
// The status of a pending payment is asked on every navigation; that must not
// use up the shared per-IP counter of other routes (Telegram login: 10 a minute).
import { expect, test, vi } from 'vitest';
import { GET as orderStatus } from '../../app/api/orders/status/route';
import { rateLimit } from '../lib/rate-limit';

vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: () => { throw new Error('not needed'); } }));

test('order status has its own limit', async () => {
  const request = () => new Request('http://localhost/api/orders/status?ref=', { headers: { 'x-forwarded-for': '10.1.2.3' } });
  const codes = [];
  for (let i = 0; i < 31; i++) codes.push((await orderStatus(request())).status);
  expect(codes.slice(0, 30)).not.toContain(429);
  expect(codes[30]).toBe(429);
  expect(rateLimit(request(), { maxRequests: 10, windowMs: 60_000 }).success).toBe(true);
});
