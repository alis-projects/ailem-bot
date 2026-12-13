// @vitest-environment node
import { beforeEach, expect, test, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { GET } from '../../app/api/me/bonus/history/route';
import { getSessionUser } from '../lib/customerSession';
import { createServerSupabaseClient } from '../lib/supabase-server';

vi.mock('../lib/customerSession', () => ({ getSessionUser: vi.fn() }));
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: vi.fn() }));

const customerId = '26249f5b-80b6-4ccf-af14-b87043e8277d';
const now = '2026-12-14T09:00:00Z';
const ownOrder = 'order-owned';
const otherOrder = 'order-invited-customer';
const request = (query = '') => new Request(`http://localhost/api/me/bonus/history${query}`, {
  headers: { Authorization: 'Bearer local-customer-fixture' },
});

function fixture(answer) {
  const fetch = vi.fn(async (input, init) => {
    const url = new URL(input);
    return Response.json(answer(url, init));
  });
  createServerSupabaseClient.mockReturnValue(createClient('https://database.test', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch },
  }));
  return fetch;
}

beforeEach(() => {
  vi.resetAllMocks();
  getSessionUser.mockResolvedValue({ id: customerId });
});

test('bonus history requires a session and rejects invalid cursors without reading the ledger', async () => {
  const fetch = fixture(() => []);
  getSessionUser.mockResolvedValueOnce(null);
  const guest = await GET(request());
  expect(guest.status).toBe(401);
  expect(guest.headers.get('Cache-Control')).toBe('no-store');
  const invalid = await GET(request('?before=9223372036854775808'));
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: 'BAD_CURSOR' });
  expect(fetch).not.toHaveBeenCalled();
});

test('history paginates by precise ledger ID and links only orders owned by the customer', async () => {
  const cursor = '9223372036854775777';
  const ids = Array.from({ length: 31 }, (_, index) => String(9223372036854775806n - BigInt(index)));
  const rows = ids.map(id => ({ id, kind: 'earned', amount: 12, created_at: now }));
  rows[0] = { ...rows[0], kind: 'bonus_reserved', order_id: ownOrder, amount: 200, actor: 'private@example.test' };
  rows[1] = { ...rows[1], kind: 'commission', order_id: otherOrder };
  const fetch = fixture((url, init) => {
    switch (url.pathname) {
      case '/rest/v1/bonus_history':
        expect(url.searchParams.get('select')).toBe('id::text,order_id,kind,amount,created_at');
        expect(url.searchParams.get('user_id')).toBe(`eq.${customerId}`);
        expect(url.searchParams.get('order')).toBe('id.desc');
        expect(url.searchParams.get('limit')).toBe('31');
        return url.searchParams.has('id') ? [rows[30]] : rows;
      case '/rest/v1/orders':
        expect(url.searchParams.get('user_id')).toBe(`eq.${customerId}`);
        expect(url.searchParams.get('id')).toBe(`in.(${ownOrder},${otherOrder})`);
        return [{ id: ownOrder, order_number: 'ORD-1040', bonus_reservation: 'spent' }];
      case '/rest/v1/rpc/cart_bonus_balance':
        expect(JSON.parse(init.body)).toEqual({ p_user_id: customerId });
        return 1200;
      default:
        throw new Error('Unexpected endpoint');
    }
  });
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(createServerSupabaseClient).toHaveBeenCalledWith({ noStore: true });
  const first = await response.json();
  expect(first.entries).toHaveLength(30);
  expect(first.entries.slice(0, 2)).toEqual([
    { id: ids[0], kind: 'bonus_spent', amount: 200, createdAt: now, orderNumber: 'ORD-1040' },
    { id: ids[1], kind: 'commission', amount: 12, createdAt: now, orderNumber: null },
  ]);
  expect(first.balance).toBe(1200);
  expect(first.nextCursor).toBe(cursor);
  expect((await (await GET(request(`?before=${cursor}`))).json())).toEqual({
    balance: 1200,
    entries: [{ id: ids[30], kind: 'earned', amount: 12, createdAt: now, orderNumber: null }],
    nextCursor: null,
  });
  const paged = fetch.mock.calls.map(([input]) => new URL(input)).find(url => url.searchParams.has('id') && url.pathname.endsWith('/bonus_history'));
  expect(paged.searchParams.get('id')).toBe(`lt.${cursor}`);
});
