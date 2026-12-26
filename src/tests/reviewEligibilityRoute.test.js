// @vitest-environment node
// GET /api/reviews/eligibility — the product page's review hint uses the same
// purchase / one-review rule as POST /api/reviews (Sharhlar audit item 6).
import { beforeEach, expect, test, vi } from 'vitest';

const P = 'a14b1f49-dcdf-4061-b73f-efd0beddc017';
const m = vi.hoisted(() => ({ sessionUser: null, orders: [], ownReview: null, calls: [] }));
vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({
    from: (table) => {
      const st = { table, head: false, filters: [] };
      const q = {
        select: (_cols, opts) => { st.head = !!opts?.head; return q; },
        eq: (k, v) => { st.filters.push([k, v]); return q; },
        in: (k, v) => { st.filters.push([k, v]); return q; },
        order: () => q, limit: () => q,
        maybeSingle: async () => { m.calls.push(`${table}:own`); return { data: m.ownReview, error: null }; },
        then: (res) => {
          m.calls.push(`${table}:${st.head ? 'count' : 'list'}`);
          if (table === 'orders') return res({ data: m.orders, error: null });
          return res({ count: m.ownReview ? 1 : 0, error: null });
        }
      };
      return q;
    }
  })
}));
vi.mock('../lib/customerSession', () => ({ getSessionUser: async () => m.sessionUser }));
import { GET } from '../../app/api/reviews/eligibility/route';

let n = 0;
const call = async (productId = P) => {
  const res = await GET(new Request(`http://localhost/api/reviews/eligibility?productId=${productId}`, { headers: { 'x-forwarded-for': `10.2.0.${++n % 250}`, ...(m.sessionUser && { 'x-ailem-customer': m.sessionUser.id }) } }));
  return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
};
const order = (status, item) => ({ id: `o-${status}`, status, items: [item] });

beforeEach(() => { m.sessionUser = { id: 'u-1', name: 'X' }; m.orders = []; m.ownReview = null; m.calls = []; });

test('guest → login, nothing else is read', async () => {
  m.sessionUser = null;
  const r = await call();
  expect(r.body).toEqual({ state: 'login' });
  expect(m.calls).toEqual([]);
  expect(r.cache).toBe('no-store');
});

test('delivered order with the product (new item format), no review → can_write', async () => {
  m.orders = [order('delivered', { productId: P, productName: 'A' })];
  expect((await call()).body).toEqual({ state: 'can_write' });
});

test('old item format {id, name} counts the same', async () => {
  m.orders = [order('completed', { id: P, name: 'A' })];
  expect((await call()).body).toEqual({ state: 'can_write' });
});

test('no received order with the product → not_received', async () => {
  m.orders = [];
  expect((await call()).body).toEqual({ state: 'not_received' });
});

test('own review waiting → pending; approved → published (even without a received order now)', async () => {
  m.ownReview = { approved: false };
  expect((await call()).body).toEqual({ state: 'pending' });
  m.ownReview = { approved: true };
  expect((await call()).body).toEqual({ state: 'published' });
});

test('only the state is returned', async () => {
  m.orders = [order('delivered', { productId: P })];
  const r = await call();
  expect(Object.keys(r.body)).toEqual(['state']);
});

test('bad product id → 400', async () => {
  expect((await call('not-a-uuid')).status).toBe(400);
});
