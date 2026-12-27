// @vitest-environment node
// How many requests every counter refused, in the server log. Real routes and
// the real limiter.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { POST as payme } from '../../app/api/payme-webhook/route';
import { POST as support } from '../../app/api/support/message/route';
import { rateLimit } from '../lib/rate-limit';

vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: vi.fn() }));

const IP = '203.0.113.77', PHONE = '+998901234567', KEY = 'synthetic-wrong-key';
const ACCOUNT = '44444444-4444-4444-8444-444444444444';
const AUTHORIZATION = `Basic ${Buffer.from(`Paycom:${KEY}`).toString('base64')}`;
const post = (route) => route(new Request('http://localhost/api', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-forwarded-for': IP, authorization: AUTHORIZATION },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'PerformTransaction', params: { id: PHONE } })
}));
const times = async (count, send) => { for (let i = 0; i < count; i++) await send(); };
let written;
const lines = () => written.join('').split('\n').filter(Boolean);

beforeEach(() => {
  vi.useFakeTimers();
  written = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => written.push(String(text)));
  vi.stubEnv('PAYME_KEY', 'synthetic-live-key');
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test('one line a minute says how many requests every counter refused', async () => {
  await times(37, () => post(payme));
  await times(18, () => post(support));
  expect(lines()).toEqual([]);
  vi.advanceTimersByTime(60_000);
  expect(lines().map(line => JSON.parse(line))).toEqual([
    { event: 'rate_limited', refused: { 'payme-webhook-denied': 7, 'support-message': 3 } }
  ]);
});

test('the next line counts from zero, and a minute without refusals writes nothing', () => {
  const send = () => rateLimit(new Request('http://localhost/'), { bucket: 'again', maxRequests: 1, windowMs: 600_000 });
  send(); send(); send();
  vi.advanceTimersByTime(60_000);
  vi.advanceTimersByTime(180_000);
  expect(lines()).toHaveLength(1);
  send();
  vi.advanceTimersByTime(60_000);
  expect(lines().map(line => JSON.parse(line).refused)).toEqual([{ again: 2 }, { again: 1 }]);
});

test('the line has no address, account, phone or key', async () => {
  await times(40, () => post(payme));
  const request = new Request('http://localhost/', { headers: { 'x-forwarded-for': IP } });
  await times(3, () => rateLimit(request, { bucket: 'private', maxRequests: 1, subject: ACCOUNT }));
  vi.advanceTimersByTime(60_000);
  expect(lines()).toHaveLength(1);
  for (const secret of [IP, ACCOUNT, PHONE, KEY, AUTHORIZATION]) expect(lines()[0]).not.toContain(secret);
});

test('a server that stops writes what it has counted', () => {
  const send = () => rateLimit(new Request('http://localhost/'), { bucket: 'stopping', maxRequests: 1 });
  send(); send();
  const added = process.listeners('exit').filter(listener => listener.name === 'reportRefusals');
  expect(added).toHaveLength(1);
  added[0]();
  expect(lines().map(line => JSON.parse(line).refused)).toEqual([{ stopping: 1 }]);
});
