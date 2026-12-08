// useCartQuote: first request at once, debounce inside a burst, only the
// answer to the latest request counts, pending until it arrives.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useCartQuote } from '../hooks/useCartQuote';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
let calls;
const fetchQuote = (req, opts) => { const d = deferred(); calls.push({ req, opts, ...d }); return d.promise; };
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => { calls = []; vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-08T10:00:00Z')); });
afterEach(() => vi.useRealTimers());

const setup = (initial) => renderHook(({ r }) => useCartQuote(r, { delay: 400, fetchQuote }), { initialProps: { r: initial } });

test('the first request goes out at once; pending until its answer', async () => {
  const { result } = setup({ q: 1 });
  expect(result.current.pending).toBe(true);
  await flush();
  expect(calls).toHaveLength(1);
  expect(calls[0].req).toEqual({ q: 1 });
  await act(async () => { calls[0].resolve({ total: 100 }); });
  expect(result.current).toMatchObject({ pending: false, quote: { total: 100 }, error: null });
});

test('a burst of quick changes: one more request after the changes stop', async () => {
  const { result, rerender } = setup({ q: 1 });
  await flush();
  await act(async () => { calls[0].resolve({ total: 100 }); });
  vi.advanceTimersByTime(50);
  rerender({ r: { q: 2 } });
  expect(result.current.pending).toBe(true);
  expect(result.current.quote).toBeNull();   // never the old amount while recalculating
  vi.advanceTimersByTime(100);
  rerender({ r: { q: 3 } });
  vi.advanceTimersByTime(100);
  rerender({ r: { q: 4 } });
  await flush();
  expect(calls).toHaveLength(1);
  await act(async () => { vi.advanceTimersByTime(399); });
  expect(calls).toHaveLength(1);
  await act(async () => { vi.advanceTimersByTime(1); });
  await flush();
  expect(calls).toHaveLength(2);
  expect(calls[1].req).toEqual({ q: 4 });
  await act(async () => { calls[1].resolve({ total: 400 }); });
  expect(result.current).toMatchObject({ pending: false, quote: { total: 400 } });
});

test('a change after a quiet period is sent at once again', async () => {
  const { rerender } = setup({ q: 1 });
  await flush();
  await act(async () => { calls[0].resolve({ total: 100 }); });
  vi.advanceTimersByTime(1000);
  rerender({ r: { q: 2 } });
  await flush();
  expect(calls).toHaveLength(2);
});

test('only the answer to the latest request counts, even when an older one arrives later', async () => {
  const { result, rerender } = setup({ q: 1 });
  await flush();
  vi.advanceTimersByTime(1000);
  rerender({ r: { q: 2 } });
  await flush();
  expect(calls).toHaveLength(2);
  expect(calls[0].opts.signal.aborted).toBe(true);
  await act(async () => { calls[1].resolve({ total: 200 }); });
  expect(result.current.quote).toEqual({ total: 200 });
  // the stale first answer lands afterwards: ignored
  await act(async () => { calls[0].resolve({ total: 100 }); });
  expect(result.current).toMatchObject({ pending: false, quote: { total: 200 } });
  // and a stale error is ignored too
  vi.advanceTimersByTime(1000);
  rerender({ r: { q: 3 } });
  await flush();
  vi.advanceTimersByTime(1000);
  rerender({ r: { q: 4 } });
  await flush();
  await act(async () => { calls[2].reject(Object.assign(new Error('late'), { code: 'NETWORK' })); });
  expect(result.current).toMatchObject({ pending: true, error: null });
  await act(async () => { calls[3].resolve({ total: 400 }); });
  expect(result.current).toMatchObject({ pending: false, quote: { total: 400 }, error: null });
});

test('going back to an earlier request asks again instead of reusing an older answer', async () => {
  const { result, rerender } = setup({ q: 1 });
  await flush();
  await act(async () => { calls[0].resolve({ total: 100 }); });
  vi.advanceTimersByTime(1000);
  rerender({ r: { q: 2 } });
  await flush();
  rerender({ r: { q: 1 } });
  expect(result.current.pending).toBe(true);
  await act(async () => { vi.advanceTimersByTime(400); });
  await flush();
  expect(calls.at(-1).req).toEqual({ q: 1 });
  await act(async () => { calls.at(-1).resolve({ total: 101 }); });
  expect(result.current.quote).toEqual({ total: 101 });
});

test('an error is reported for the latest request and retry asks again', async () => {
  const { result } = setup({ q: 1 });
  await flush();
  await act(async () => { calls[0].reject(Object.assign(new Error('offline'), { code: 'NETWORK' })); });
  expect(result.current).toMatchObject({ pending: false, quote: null, error: { code: 'NETWORK' } });
  vi.advanceTimersByTime(1000);
  act(() => result.current.retry());
  expect(result.current.pending).toBe(true);
  expect(result.current.error).toBeNull();
  await flush();
  await act(async () => { calls[1].resolve({ total: 100 }); });
  expect(result.current).toMatchObject({ pending: false, quote: { total: 100 } });
});

test('null request: nothing sent, not pending', async () => {
  const { result } = setup(null);
  await flush();
  expect(calls).toHaveLength(0);
  expect(result.current.pending).toBe(false);
});
