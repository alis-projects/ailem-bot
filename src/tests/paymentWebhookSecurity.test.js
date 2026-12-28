// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { POST as payme } from '../../app/api/payme-webhook/route';
import { POST as click } from '../../app/api/click-webhook/route';

const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
const afterResponse = vi.hoisted(() => vi.fn());
vi.mock('next/server', async importOriginal => ({ ...await importOriginal(), after: afterResponse }));
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: () => db }));
vi.mock('../lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));

const paymeKey = 'synthetic-live-key';
const clickKey = 'synthetic-click-key';
const basic = (login, key) => `Basic ${Buffer.from(`${login}:${key}`).toString('base64')}`;
const post = (handler, body, headers = {}) => handler(new Request('http://localhost/', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
}));
const paymeCall = (authorization, method = 'UnknownMethod') => post(
  payme, { jsonrpc: '2.0', id: 12, method, params: { id: '12' } }, { authorization },
);
const clickBody = (method) => {
  const body = {
    method, click_trans_id: 123, service_id: '5', merchant_trans_id: '12',
    amount: '10', action: method === 'prepare' ? 0 : 1, sign_time: '2026-12-08 12:00:00',
  };
  if (method === 'complete') body.merchant_prepare_id = 99;
  const input = `${body.click_trans_id}${body.service_id}${clickKey}${body.merchant_trans_id}${body.merchant_prepare_id ?? ''}${body.amount}${body.action}${body.sign_time}`;
  return { ...body, sign_string: createHash('md5').update(input).digest('hex') };
};

beforeEach(() => {
  vi.stubEnv('PAYME_KEY', paymeKey);
  vi.stubEnv('PAYME_TEST_KEY', 'synthetic-test-key');
  vi.stubEnv('PAYME_ADDITIONAL_KEYS', ' synthetic-rotation-key, ');
  vi.stubEnv('NEXT_PUBLIC_PAYME_MERCHANT_ID', 'test-merchant');
  vi.stubEnv('CLICK_SECRET_KEY', clickKey);
  vi.stubEnv('CLICK_SERVICE_ID', '5');
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'synthetic-token');
  vi.stubEnv('NEXT_PUBLIC_ADMIN_CHAT_ID', '9');
  db.from.mockReset();
  db.rpc.mockReset();
  afterResponse.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Payme authorization', () => {
  test.each([
    ['Paycom', paymeKey],
    ['test-merchant', paymeKey],
    ['Paycom', 'synthetic-rotation-key'],
  ])('keeps the JSON-RPC contract for %s', async (login, key) => {
    const response = await paymeCall(basic(login, key));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      jsonrpc: '2.0', id: 12, error: { code: -32601, message: 'Method not found' },
    });
  });

  test.each(['Basic bad', basic('Paycom', 'synthetic-live-kez')])('rejects a wrong credential', async (header) => {
    const response = await paymeCall(header);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ jsonrpc: '2.0', id: 12, error: { code: -32504 } });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  test.each(['true', 'false', undefined])('accepts the test key only for an explicit test build (%s)', async (mode) => {
    vi.stubEnv('NEXT_PUBLIC_PAYME_TEST_MODE', mode);
    const response = await paymeCall(basic('Paycom', 'synthetic-test-key'));
    expect(response.status).toBe(200);
    expect((await response.json()).error.code).toBe(mode === 'true' ? -32601 : -32504);
  });

  test('a test key repeated in the live or rotation configuration is still denied in live mode', async () => {
    vi.stubEnv('NEXT_PUBLIC_PAYME_TEST_MODE', 'false');
    vi.stubEnv('PAYME_KEY', 'synthetic-test-key');
    vi.stubEnv('PAYME_ADDITIONAL_KEYS', ' synthetic-rotation-key, synthetic-test-key ');
    const denied = await paymeCall(basic('Paycom', 'synthetic-test-key'));
    const allowed = await paymeCall(basic('Paycom', 'synthetic-rotation-key'));
    expect((await denied.json()).error.code).toBe(-32504);
    expect((await allowed.json()).error.code).toBe(-32601);
  });

  test('keeps the internal error code and hides the exception text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.rpc.mockRejectedValueOnce(new Error('private database failure'));
    const response = await paymeCall(basic('Paycom', paymeKey), 'PerformTransaction');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      jsonrpc: '2.0', id: 12, error: { code: -32400, message: 'Internal error' },
    });
  });
});

test.each(['created', 'existing'])('Payme returns the %s transaction before claiming inventory alerts', async (result) => {
  db.rpc
    .mockResolvedValueOnce({ data: { result, create_time: 1000, state: 1 } })
    .mockResolvedValueOnce({ data: [] });

  const response = await post(payme, {
    jsonrpc: '2.0', id: 12, method: 'CreateTransaction',
    params: { id: 'tx', time: 1000, amount: 1000, account: { order_id: '12' } },
  }, { authorization: basic('Paycom', paymeKey) });

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    jsonrpc: '2.0', id: 12, result: { create_time: 1000, transaction: 'tx', state: 1 },
  });
  expect(db.rpc.mock.calls.map(([name]) => name)).toEqual(['payme_create_transaction']);
  expect(afterResponse).toHaveBeenCalledTimes(1);

  await afterResponse.mock.calls[0][0]();
  expect(db.rpc).toHaveBeenLastCalledWith('claim_inventory_alerts');
});

describe('Click signatures', () => {
  test('accepts a correctly signed prepare request', async () => {
    const query = { select: () => query, eq: () => query, single: async () => ({ data: null }) };
    db.from.mockReturnValueOnce(query);
    const response = await post(click, clickBody('prepare'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ error: -5, merchant_prepare_id: 0 });
    expect(db.from).toHaveBeenCalledWith('orders');
  });

  test.each(['short', 'X'.repeat(32), 1234])('keeps error -1 for a bad digest', async (digest) => {
    const response = await post(click, { ...clickBody('complete'), sign_string: digest });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ error: -1, error_note: 'Invalid signature' });
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

async function paymentNotifications(provider, overrides = {}) {
  vi.useFakeTimers();
  const send = vi.fn().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', send);
  const order = {
    order_number: 'ORD-12', user_telegram_id: '11', user_name: '<b>Ali & Vali</b>',
    items: [{ productId: '12', productName: 'Choyshab <1>', quantity: 1, price: 10 }],
    courier: 'Yetkazish & olish', delivery_info: { address: '<address>' }, total: 10,
    ...overrides,
  };

  db.rpc.mockResolvedValueOnce({ data: {
    result: provider === 'Payme' ? 'performed' : 'completed', order, perform_time: 2000,
  } }).mockResolvedValueOnce({ data: [
    { id: 1, product_name: 'Choyshab <1>', variant_label: 'Oq / M', kind: 'low', stock: 1 }
  ] });

  const responsePromise = provider === 'Payme'
    ? paymeCall(basic('Paycom', paymeKey), 'PerformTransaction')
    : post(click, clickBody('complete'));
  await vi.advanceTimersByTimeAsync(2000);
  const response = await responsePromise;
  const reply = await response.json();
  expect(response.status).toBe(200);
  if (provider === 'Payme') {
    expect(reply).toMatchObject({ jsonrpc: '2.0', id: 12, result: { state: 2 } });
    expect(db.rpc.mock.calls.map(([name]) => name)).toEqual(['payme_perform_transaction']);
    expect(afterResponse).toHaveBeenCalledTimes(1);
    await afterResponse.mock.calls[0][0]();
  } else {
    expect(reply).toMatchObject({ error: 0, error_note: 'Success', merchant_prepare_id: 99 });
  }

  const notifications = send.mock.calls.map(([, request]) => JSON.parse(request.body));
  expect(db.rpc).toHaveBeenLastCalledWith('claim_inventory_alerts');
  return notifications;
}

describe.each(['Payme', 'Click'])('%s admin payment contact', provider => {
  test.each([
    ['+998901234567', '+441234567890', '+998901234567'],
    ['  ', '+998900000001', '+998900000001'],
    [undefined, '+998900000001', '+998900000001'],
    [undefined, undefined, "Noma'lum"],
    ['<123>', undefined, '&lt;123&gt;'],
  ])('order %s, profile %s → %s', async (phone, user_phone, expected) => {
    const messages = await paymentNotifications(provider, {
      delivery_info: phone === undefined ? null : { phone }, user_phone,
    });
    const admin = messages.find(({ text }) => text.includes('Yangi buyurtma'));
    expect(admin.text.split('\n')).toContain(`Telefon: ${expected}`);
    if (user_phone && phone?.trim()) expect(admin.text).not.toContain(user_phone);
  });
});

test.each(['Payme', 'Click'])('%s escapes notification data and keeps Telegram HTML formatting', async (provider) => {
  const notifications = await paymentNotifications(provider);
  expect(notifications).toHaveLength(3);
  expect(notifications.every(({ parse_mode }) => parse_mode === 'HTML')).toBe(true);
  expect(notifications.find(({ text }) => text.includes('Yangi buyurtma'))?.text)
    .toContain('Mijoz: &lt;b&gt;Ali &amp; Vali&lt;/b&gt;');
  expect(notifications.find(({ text }) => text.includes('Yangi buyurtma'))?.text)
    .toContain('Choyshab &lt;1&gt;');
  expect(notifications.find(({ text }) => text.includes('Yangi buyurtma'))?.text)
    .toContain('Manzil:</b> &lt;address&gt;');
  expect(notifications.find(({ text }) => text.includes('Kam zaxira'))?.text)
    .toContain('<b>Choyshab &lt;1&gt; — Oq / M</b>');
  expect(notifications.find(({ chat_id }) => chat_id === '11')?.text)
    .toContain('Yetkazish &amp; olish');
});
