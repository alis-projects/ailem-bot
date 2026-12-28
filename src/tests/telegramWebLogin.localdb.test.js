// @vitest-environment node
// Sign-in through Telegram against a REAL local database: the routes run here,
// Telegram is replaced (helpers/fakeTelegram.js). Skipped without LOCAL_DB_URL
// and LOCAL_DB_SERVICE_ROLE_KEY; refuses non-local URLs.
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { GET as start } from '../../app/api/auth/telegram/start/route';
import { GET as callback } from '../../app/api/auth/telegram/callback/route';
import { GET as profile } from '../../app/api/me/route';
import { GET as myOrders } from '../../app/api/me/orders/route';
import { fakeTelegram } from './helpers/fakeTelegram';

const url = process.env.LOCAL_DB_URL, key = process.env.LOCAL_DB_SERVICE_ROLE_KEY;
const enabled = Boolean(url && key);
if (enabled && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) throw new Error('refusing non-local URLs');

const CLIENT_ID = '991010101', CLIENT_SECRET = 'synthetic-client-secret';
const APP = 'http://localhost:3000';

describe.skipIf(!enabled)('Telegram sign-in with the local database', () => {
  const tag = `tw-${Date.now()}`;
  const known = 9_500_000_000 + Math.floor(Math.random() * 1e8), fresh = known + 1;
  let service, telegram, userId, n = 0;

  const open = (route, address, cookie = '', headers = {}) => route(new Request(new URL(address, APP), {
    headers: { host: 'localhost:3000', 'x-forwarded-for': `10.55.0.${++n}`, cookie, ...headers }
  }));
  const cookieOf = (response, name) => response.headers.getSetCookie().find(c => c.startsWith(`${name}=`))?.split(';')[0];
  const signIn = async (claims) => {
    const asked = await open(start, '/api/auth/telegram/start');
    const response = await open(callback, telegram.confirm(asked.headers.get('location'), claims), cookieOf(asked, 'ailem_login'));
    expect(response.headers.get('location')).toBe('/');
    const cookie = cookieOf(response, 'ailem_session');
    return { cookie, user: (await (await open(profile, '/api/me', cookie)).json()).user };
  };

  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, NEXT_PUBLIC_APP_URL: APP,
      TELEGRAM_OIDC_CLIENT_ID: CLIENT_ID, TELEGRAM_OIDC_CLIENT_SECRET: CLIENT_SECRET, CUSTOMER_SESSION_SECRET: 's'.repeat(40)
    })) vi.stubEnv(name, value);
    const realFetch = globalThis.fetch;
    telegram = fakeTelegram({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
    vi.stubGlobal('fetch', (input, init) => (String(input?.url ?? input).startsWith(url) ? realFetch(input, init) : telegram.fetch(input, init)));
    service = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await service.from('users').insert({
      telegram_id: String(known), name: 'Eski Mijoz', username: 'eski', phone: '+998900000001', referral_code: tag, referred_by: 'DOST',
      bonus_points: 15000, total_orders: 1, favorites: ['p1', 'p2'], cart: [{ id: 'A', name: 'A', price: 1000, quantity: 2 }]
    }).select('id').single();
    if (error) throw error;
    userId = data.id;
    const order = await service.from('orders').insert({
      id: tag, order_number: tag, user_id: userId, user_name: 'Eski Mijoz', user_phone: '+998900000001', status: 'delivered',
      total: 1000, subtotal: 1000, delivery_fee: 0, items: [{ productId: 'A', name: 'A', quantity: 1, price: 1000 }], delivery_info: { type: 'self_pickup' }
    });
    if (order.error) throw order.error;
  });
  afterAll(async () => {
    if (service) {
      await service.from('orders').delete().eq('id', tag);
      await service.from('users').delete().in('telegram_id', [String(known), String(fresh)]);
    }
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const rowOf = async (telegramId) => (await service.from('users').select('*').eq('telegram_id', String(telegramId))).data;

  test('an existing customer keeps the account, bonuses, cart, favorites and orders', async () => {
    const [before] = await rowOf(known);
    const { cookie, user } = await signIn({ id: known, name: 'Yangi Ism', preferred_username: 'yangi' });
    expect(user).toMatchObject({ id: userId, bonus_points: 15000, favorites: ['p1', 'p2'], cart: before.cart, referral_code: tag, phone: '+998900000001' });
    const [after] = await rowOf(known);
    const own = ({ name: _n, username: _u, updated_at: _t, ...rest }) => rest;
    expect(own(after)).toEqual(own(before));
    expect([after.name, after.username]).toEqual(['Yangi Ism', 'yangi']);
    const { orders } = await (await open(myOrders, '/api/me/orders', cookie, { 'x-ailem-customer': userId })).json();
    expect(orders.map(o => o.id)).toEqual([tag]);
  });

  test('five first sign-ins at once make one account', async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => signIn({ id: fresh, name: 'Birinchi Kirish' })));
    const rows = await rowOf(fresh);
    expect(rows).toHaveLength(1);
    expect(new Set(all.map(({ user }) => user.id))).toEqual(new Set([rows[0].id]));
    expect(rows[0].bonus_points).toBe(0);
  });
});
