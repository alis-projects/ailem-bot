// @vitest-environment node
// The account of a Telegram customer: found or created once.
import { beforeEach, expect, test, vi } from 'vitest';
import { saveTelegramCustomer } from '../lib/telegramCustomer';

const profile = { id: '42', first_name: 'Anna', last_name: '', username: 'anna', photo_url: '' };
let users, inserts, readError, beforeInsert;

// Like PostgREST over a table with UNIQUE telegram_id and referral_code
const db = {
  from() {
    const filters = [];
    let act = async () => ({ data: users.find(u => filters.every(([k, v]) => String(u[k]) === String(v))) ?? null, error: null });
    const read = act;
    const q = {
      select: () => q,
      eq: (k, v) => { filters.push([k, v]); return q; },
      update(fields) { act = async () => { const { data } = await read(); return { data: Object.assign(data, fields), error: null }; }; return q; },
      insert(rows) {
        act = async () => {
          const row = Array.isArray(rows) ? rows[0] : rows;
          inserts.push(row);
          await beforeInsert?.(row);
          const taken = ['telegram_id', 'referral_code'].find(k => users.some(u => String(u[k]) === String(row[k])));
          if (taken) return { data: null, error: { code: '23505', message: `duplicate key: ${taken}` } };
          const saved = { id: `new-${users.length}`, ...row };
          users.push(saved);
          return { data: saved, error: null };
        };
        return q;
      },
      maybeSingle: () => (readError && act === read ? Promise.resolve({ data: null, error: readError }) : act()),
      single: () => act()
    };
    return q;
  }
};

beforeEach(() => {
  users = [];
  inserts = [];
  readError = null;
  beforeInsert = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

test('two first sign-ins at once share one account', async () => {
  let waiting = 0, release;
  const both = new Promise(resolve => { release = resolve; });
  beforeInsert = async () => { if (++waiting === 2) release(); await both; };
  const [one, two] = await Promise.all([saveTelegramCustomer(db, profile), saveTelegramCustomer(db, profile)]);
  expect(inserts).toHaveLength(2);
  expect(users).toHaveLength(1);
  expect(one?.id).toBe(users[0].id);
  expect(two?.id).toBe(users[0].id);
});

test('an account that cannot be read is not created again', async () => {
  users = [{ id: 'anna', telegram_id: '42', name: 'Anna', bonus_points: 15000 }];
  readError = { code: 'PGRST000', message: 'offline' };
  expect(await saveTelegramCustomer(db, profile)).toBeNull();
  expect(inserts).toEqual([]);
});

test('a referral code that is already taken is replaced', async () => {
  vi.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(0.5).mockReturnValue(0.7);
  const other = await saveTelegramCustomer(db, { ...profile, id: '43' });
  const anna = await saveTelegramCustomer(db, profile);
  expect(anna?.telegram_id).toBe('42');
  expect(anna.referral_code).not.toBe(other.referral_code);
});

test('a returning customer keeps everything but the Telegram name and photo', async () => {
  const saved = { id: 'anna', telegram_id: '42', name: 'Eski', username: 'old', photo_url: 'old.jpg', bonus_points: 15000, cart: [{ id: 'A' }], favorites: ['p1'], referral_code: 'A1', role: 'admin', phone: '+998900000001' };
  users = [structuredClone(saved)];
  expect(await saveTelegramCustomer(db, { id: '42', first_name: '', last_name: '', username: '', photo_url: '' })).toEqual(saved);
  expect(await saveTelegramCustomer(db, profile)).toEqual({ ...saved, name: 'Anna', username: 'anna' });
});
