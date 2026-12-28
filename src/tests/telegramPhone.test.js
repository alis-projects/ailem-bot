// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { POST } from '../../app/api/auth/telegram-app-login/route';
import { fakeTelegram, signIdToken } from './helpers/fakeTelegram';
import { database, resetWorld, world } from './helpers/twoCustomers';

const connect = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: connect }));
const clientId = '991010101';
const contact = { phone_number: '998901234567', phone_number_verified: true };
async function login(claims) {
  const idToken = await signIdToken({ id: 42, aud: clientId, ...claims });
  return POST(new Request('https://www.ailem.uz/api/auth/telegram-app-login', {
    method: 'POST', body: JSON.stringify({ idToken, ...contact })
  }));
}

beforeEach(() => {
  resetWorld();
  vi.stubEnv('TELEGRAM_OIDC_CLIENT_ID', clientId);
  vi.stubGlobal('fetch', fakeTelegram({ clientId }).fetch);
  connect.mockReset().mockImplementation(() => {
    const db = database();
    world.tables.customer_mobile_sessions = [];
    db.rpc = async (name, args) => {
      if (name === 'claim_customer_mobile_session') {
        world.tables.customer_mobile_sessions.push({ id: args.p_id });
        return { data: true };
      }
      return { data: 0 };
    };
    return db;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test.each([{}, { ...contact, phone_number_verified: false }, { ...contact, phone_number_verified: 'true' },
  { ...contact, phone_number: '99890bad' }, { ...contact, phone_number: 998901234567 },
  { ...contact, phone_number: '9981234' }])('mobile login needs signed verified phone %j even for a saved customer', async claims => {
  const response = await login(claims);
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'TELEGRAM_PHONE_REQUIRED' });
  expect(connect).not.toHaveBeenCalled();
});

test.each([null, '', '+998900000001'])('mobile login fills only an empty contact (%s)', async phone => {
  world.tables.users[0].phone = phone;
  const response = await login(contact);
  expect(response.status).toBe(200);
  expect((await response.json()).user.phone).toBe(phone || '+998901234567');
  expect(world.tables.users[0].phone).toBe(phone || '+998901234567');
});

test('a shared phone never merges different Telegram accounts', async () => {
  const response = await login({ id: 777, ...contact, phone_number: '+998900000001' });
  expect(response.status).toBe(200);
  expect(world.tables.users).toHaveLength(3);
  expect(world.tables.users[2]).toMatchObject({ telegram_id: '777', phone: '+998900000001' });
});

test('checkout saving a number during login takes priority', async () => {
  world.tables.users[0].phone = null;
  const db = connect();
  const from = db.from;
  db.from = table => {
    const query = from(table);
    const update = query.update;
    query.update = fields => {
      if (fields.phone) world.tables.users[0].phone = '+998901110000';
      return update(fields);
    };
    return query;
  };
  connect.mockReturnValueOnce(db);
  const response = await login(contact);
  expect(response.status).toBe(200);
  expect((await response.json()).user.phone).toBe('+998901110000');
  expect(world.tables.users[0].phone).toBe('+998901110000');
});
