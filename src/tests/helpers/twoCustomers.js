// Two customers and an in-memory database for the real API routes: the page
// shows one customer while the browser's session may belong to the other.
import { vi } from 'vitest';
import { SESSION_COOKIE, signBearerSession, signSession } from '../../lib/customerSession';

export const ANNA = '11111111-1111-4111-8111-111111111111', BOB = '22222222-2222-4222-8222-222222222222';
export const PRODUCT = '00000000-0000-4000-8000-000000000001';
const SECRET = 's'.repeat(40);

export const world = { session: null, tables: {}, files: [] };
const user = (id) => world.tables.users.find(u => u.id === id);

export function resetWorld() {
  vi.stubEnv('CUSTOMER_SESSION_SECRET', SECRET);
  world.session = ANNA;
  world.files = [];
  world.tables = {
    users: [
      { id: ANNA, telegram_id: '42', name: 'Anna', phone: '+998900000001', bonus_points: 15000 },
      { id: BOB, telegram_id: '43', name: 'Bob', phone: '+998900000002', bonus_points: 15000 }
    ],
    products: [{ id: PRODUCT, name: 'Choyshab', price: 100000, visible: true, variants: [], weight: 1, image: 'p.jpg', stock: 50 }],
    app_settings: [{ id: 1, bonus_config: { purchaseBonus: 1 } }],
    // both have received the product, so both may review it
    orders: [ANNA, BOB].map(id => ({ id: `received-${id}`, user_id: id, status: 'delivered', items: [{ productId: PRODUCT }] })),
    pickup_points: [], shipping_rates: [], reviews: [], review_photos: []
  };
}
export const placedOrders = () => world.tables.orders.filter(o => o.status === 'pending');
export const bonusOf = (id) => user(id).bonus_points;

export const cookieOf = (id) => `${SESSION_COOKIE}=${signSession({ uid: id, tid: user(id).telegram_id }, SECRET)}`;
export const bearerOf = (id) => `Bearer ${signBearerSession({ uid: id, tid: user(id).telegram_id, sid: '33333333-3333-4333-8333-333333333333' }, SECRET)}`;

const rpcs = {
  read_customer_mobile_session: ({ p_user_id }) => ({ ...user(p_user_id) }),
  cart_bonus_balance: ({ p_user_id }) => user(p_user_id)?.bonus_points ?? null,
  expire_unpaid_orders: () => 0,
  update_customer_cart({ p_user_id, p_expected, p_cart }) {
    const row = user(p_user_id);
    if (JSON.stringify(row.cart ?? []) !== JSON.stringify(p_expected)) return false;
    row.cart = p_cart;
    return true;
  },
  // enough for tests that send each operation once
  apply_customer_cart_operation: (args) => (rpcs.update_customer_cart(args) ? 'applied' : 'conflict'),
  merge_customer_guest_favorites({ p_user_id, p_favorites }) {
    const row = user(p_user_id);
    row.favorites = [...new Set([...(row.favorites ?? []), ...p_favorites])];
    return null;
  },
  create_customer_order({ p_order: order }) {
    const owner = user(order.user_id), points = order.bonus_points_used || 0;
    if (points > (owner?.bonus_points ?? 0)) return { result: 'insufficient_bonus' };
    if (points) owner.bonus_points -= points;
    world.tables.orders.push(structuredClone(order));
    return { result: 'created' };
  },
  create_customer_order_once(args) {
    const earlier = world.tables.orders.find(o => o.checkout_attempt_key_hash === args.p_order.checkout_attempt_key_hash);
    if (!earlier) return rpcs.create_customer_order(args);
    return { result: earlier.checkout_request_hash === args.p_order.checkout_request_hash ? 'replay' : 'attempt_conflict' };
  }
};

function query(table) {
  const filters = [];
  let run = () => world.tables[table].filter(row => filters.every(f => f(row)));
  const result = () => { const data = structuredClone(run()); return { data, count: data.length, error: null }; };
  const one = async () => ({ data: result().data[0] ?? null, error: null });
  const q = {
    select: () => q, order: () => q, limit: () => q,
    eq: (k, v) => { filters.push(row => String(row[k]) === String(v)); return q; },
    in: (k, vs) => { filters.push(row => vs.includes(row[k])); return q; },
    is: (k, v) => { filters.push(row => (row[k] ?? null) === v); return q; },
    insert(row) {
      const saved = { id: crypto.randomUUID(), ...row };
      world.tables[table].push(saved);
      run = () => [saved];
      return q;
    },
    update(fields) { const found = run; run = () => found().map(row => Object.assign(row, fields)); return q; },
    maybeSingle: one, single: one,
    then: (resolve, reject) => Promise.resolve().then(result).then(resolve, reject)
  };
  return q;
}

export const database = () => ({
  from: query,
  rpc: async (name, args) => ({ data: rpcs[name](args), error: null }),
  storage: { from: () => ({ upload: async (path) => { world.files.push(path); return { error: null }; } }) }
});

// The browser: every request carries the cookie of whoever signed in last
export const browserFetch = (routes) => async (url, { headers, ...init } = {}) => routes[url.split('?')[0]](new Request(`http://localhost${url}`, {
  ...init,
  headers: { ...headers, ...(world.session && { cookie: cookieOf(world.session) }) }
}));
