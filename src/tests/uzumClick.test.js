// @vitest-environment node
import { beforeEach, expect, test, vi } from 'vitest';
import { POST } from '../../app/api/uzum-click/route';
import { readPublicProductVisibility } from '../lib/publicCatalog';
import { rateLimit } from '../lib/rate-limit';
import { createServerSupabaseClient } from '../lib/supabase-server';

vi.mock('../lib/publicCatalog', () => ({ readPublicProductVisibility: vi.fn() }));
vi.mock('../lib/rate-limit', () => ({ rateLimit: vi.fn() }));
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: vi.fn() }));

const productId = 'c21115d0-20c4-49a6-8a18-9526f68e6dd9';
const insert = vi.fn();
const db = { from: vi.fn(() => ({ insert })) };

function request(body, contentType = 'application/json') {
  return new Request('http://localhost/api/uzum-click', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  db.from.mockReturnValue({ insert });
  insert.mockResolvedValue({ error: null });
  createServerSupabaseClient.mockReturnValue(db);
  rateLimit.mockReturnValue({ success: true });
  readPublicProductVisibility.mockResolvedValue(true);
});

test('records only the product id of a visible product without returning a click row', async () => {
  const response = await POST(request(JSON.stringify({ productId, clicked_at: '2000-01-01' })));
  expect(readPublicProductVisibility).toHaveBeenCalledWith(db, productId);
  expect(db.from).toHaveBeenCalledWith('uzum_clicks');
  expect(insert).toHaveBeenCalledExactlyOnceWith({ product_id: productId });
  expect(response.status).toBe(204);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
});

test('does not record a click for a hidden or missing product', async () => {
  readPublicProductVisibility.mockResolvedValue(false);
  const response = await POST(request(JSON.stringify({ productId })));
  expect(response.status).toBe(404);
  expect(insert).not.toHaveBeenCalled();
});

test.each([
  ['{', 'application/json'],
  ['{"productId":"bad"}', 'application/json'],
  [JSON.stringify({ productId }), 'text/plain'],
])('rejects invalid input before contacting Supabase', async (body, type) => {
  const response = await POST(request(body, type));
  expect(response.status).toBe(400);
  expect(createServerSupabaseClient).not.toHaveBeenCalled();
});

test('limits a burst before contacting Supabase', async () => {
  rateLimit.mockReturnValue({ success: false });
  const response = await POST(request(JSON.stringify({ productId })));
  expect(response.status).toBe(429);
  expect(createServerSupabaseClient).not.toHaveBeenCalled();
});

test('keeps database errors out of the response', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  insert.mockResolvedValue({ error: { code: '42501', message: 'database detail' } });
  try {
    const response = await POST(request(JSON.stringify({ productId })));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'UNAVAILABLE' });
  } finally {
    log.mockRestore();
  }
});
