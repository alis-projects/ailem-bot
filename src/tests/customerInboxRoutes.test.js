import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { admin, customer, db } = vi.hoisted(() => ({
  admin: vi.fn(), customer: vi.fn(), db: { from: vi.fn(), rpc: vi.fn() }
}));
vi.mock('../lib/adminAuth', () => ({ checkAdmin: admin }));
vi.mock('../lib/customerSession', () => ({ getSessionUser: customer }));
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: () => db }));

import { GET as readInbox, PATCH as updateInbox } from '../../app/api/me/notifications/route';
import { GET as readChat, POST as sendMessage } from '../../app/api/me/support/route';
import { POST as publish } from '../../app/api/admin/announcements/route';
import { DELETE as deleteAccount } from '../../app/api/me/account/route';
import { POST as receiveTelegramReply } from '../../app/api/support/webhook/route';

const userId = 'customer-a';
const messageId = '00000000-0000-4000-8000-000000000001';
const request = (method, body) => new Request('http://localhost/test', {
  method,
  ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:55721');
  vi.stubEnv('AILEM_STAGING_INBOX', '1');
  admin.mockResolvedValue({ status: 403 });
  customer.mockResolvedValue({ id: userId });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the notification inbox', () => {
  it('stays offline before migrations and for remote databases', async () => {
    vi.stubEnv('AILEM_STAGING_INBOX', '0');
    expect((await readInbox(request('GET'))).status).toBe(404);
    vi.stubEnv('AILEM_STAGING_INBOX', '1');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://remote.example.invalid');
    expect((await publish(request('POST', {}))).status).toBe(404);
    expect(customer).not.toHaveBeenCalled();
    expect(admin).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('requires a customer and never allows caching of the response', async () => {
    customer.mockResolvedValueOnce(null);
    let response = await readInbox(request('GET'));
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(db.rpc).not.toHaveBeenCalled();

    db.rpc.mockResolvedValue({ data: [{ id: 'order:1' }] });
    const eq = vi.fn(() => ({ maybeSingle: async () => ({ data: { marketing_enabled: false } }) }));
    db.from.mockReturnValue({ select: () => ({ eq }) });
    response = await readInbox(request('GET'));
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ notifications: [{ id: 'order:1' }], marketingEnabled: false });
    expect(eq).toHaveBeenCalledWith('user_id', userId);
    expect(db.rpc).toHaveBeenCalledWith('read_customer_notification_inbox', { p_user_id: userId });
  });

  it('only marks alerts belonging to the account and stores the preference for that same account', async () => {
    db.rpc.mockResolvedValue({ data: [{ id: 'order:1' }] });
    const upsert = vi.fn(async () => ({}));
    db.from.mockReturnValue({ upsert });
    expect((await updateInbox(request('PATCH', { readId: 'order:2' }))).status).toBe(404);
    expect(upsert).not.toHaveBeenCalled();

    expect((await updateInbox(request('PATCH', { readId: 'order:1', user_id: 'someone-else' }))).status).toBe(200);
    expect(db.from).toHaveBeenCalledWith('customer_inbox_reads');
    expect(upsert).toHaveBeenCalledWith(
      { user_id: userId, notification_id: 'order:1' },
      { onConflict: 'user_id,notification_id', ignoreDuplicates: true }
    );

    expect((await updateInbox(request('PATCH', { marketingEnabled: false }))).status).toBe(200);
    expect(upsert).toHaveBeenLastCalledWith(
      { user_id: userId, marketing_enabled: false }, { onConflict: 'user_id' }
    );
  });

  it('keeps chat scoped to the account and treats a lost send response as a replay', async () => {
    const thread = 'account-thread';
    const ownMessage = { id: messageId, sender: 'user', message: 'Salom' };
    const filters = [];
    const upsert = vi.fn(() => ({ select: async () => ({ data: [] }) }));
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const supportQuery = {
      eq: (key, value) => { filters.push([key, value]); return supportQuery; },
      order: () => supportQuery,
      limit: async () => ({ data: [ownMessage] }),
      maybeSingle: async () => ({ data: ownMessage })
    };
    const threadQuery = {
      select: () => ({
        eq: (key, value) => {
          expect([key, value]).toEqual(['user_id', userId]);
          return { maybeSingle: async () => ({ data: { session_id: thread } }) };
        }
      }),
      upsert: async () => ({})
    };
    db.from.mockImplementation(table => table === 'customer_support_threads'
      ? threadQuery : { select: () => supportQuery, upsert });

    const list = await readChat(new Request('http://localhost/test?session_id=other'));
    expect(await list.json()).toEqual({ messages: [ownMessage] });
    expect(filters).toEqual([['session_id', thread]]);
    filters.length = 0;
    const replay = await sendMessage(request('POST', { id: messageId, message: 'Salom', session_id: 'other' }));
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ message: ownMessage });
    expect(upsert).toHaveBeenCalledWith(
      { id: messageId, session_id: thread, sender: 'user', message: 'Salom' },
      { onConflict: 'id', ignoreDuplicates: true }
    );
    expect(filters).toEqual([['session_id', thread], ['sender', 'user'], ['id', messageId]]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('forwards a new mobile message and resolves Telegram Reply to the same account thread', async () => {
    vi.stubEnv('AILEM_STAGING_SUPPORT_BOT_TOKEN', 'fixture');
    vi.stubEnv('AILEM_STAGING_SUPPORT_ADMIN_CHAT_ID', '12345');
    vi.stubEnv('AILEM_STAGING_SUPPORT_WEBHOOK_SECRET', 'fixture-secret');
    const fetch = vi.fn(async () => Response.json({ ok: true, result: { message_id: 77 } }));
    vi.stubGlobal('fetch', fetch);
    customer.mockResolvedValue({ id: userId, name: 'Mijoz' });
    const thread = '00000000-0000-4000-8000-000000000002';
    const updates = [];
    const update = vi.fn(fields => {
      const query = { eq: (key, value) => { updates.push([fields, key, value]); return query; } };
      return query;
    });
    const ownMessage = { id: messageId, sender: 'user', message: 'Salom' };
    const insert = vi.fn(async () => ({}));
    const selectUserMessages = vi.fn(() => ({ eq: vi.fn(() => ({
      eq: vi.fn(async () => ({ count: 1 }))
    })) }));
    db.from.mockImplementation(table => table === 'customer_support_threads' ? {
      upsert: async () => ({}),
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { session_id: thread } }) }) })
    } : {
      upsert: () => ({ select: async () => ({ data: [ownMessage] }) }),
      select: selectUserMessages,
      insert,
      update
    });

    const response = await sendMessage(request('POST', { id: messageId, message: ownMessage.message }));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ message: ownMessage, forwarded: true });
    expect(fetch).toHaveBeenCalledOnce();
    expect(updates).toEqual([
      [{ telegram_message_id: 77 }, 'id', messageId],
      [{ telegram_message_id: 77 }, 'sender', 'user']
    ]);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('https://api.telegram.org/botfixture/sendMessage');
    const forwarded = JSON.parse(options.body);
    expect(forwarded.chat_id).toBe('12345');
    expect(forwarded.text).toContain(`Session: ${thread}\n👤 Mijoz (ID: ${userId})\n\nSalom`);

    const reply = await receiveTelegramReply(new Request('http://localhost/test', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': 'fixture-secret' },
      body: JSON.stringify({ message: {
        message_id: 8, from: { id: 12345 }, text: 'Javob', reply_to_message: { text: forwarded.text }
      } })
    }));
    expect(reply.status).toBe(200);
    expect(insert).toHaveBeenCalledWith({
      session_id: thread, sender: 'admin', message: 'Javob', telegram_message_id: 8
    });
  });

  it('retries a failed Telegram forward when the app replays the message', async () => {
    vi.stubEnv('AILEM_STAGING_SUPPORT_BOT_TOKEN', 'fixture');
    vi.stubEnv('AILEM_STAGING_SUPPORT_ADMIN_CHAT_ID', '12345');
    customer.mockResolvedValue({ id: userId, name: 'Mijoz' });
    const thread = '00000000-0000-4000-8000-000000000003';
    const ownMessage = { id: messageId, sender: 'user', message: 'Salom' };
    let saved = { ...ownMessage, telegram_message_id: null };
    let inserted = false;
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 502 }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: { message_id: 91 } }));
    vi.stubGlobal('fetch', fetch);
    const lookup = { eq: () => lookup, maybeSingle: async () => ({ data: saved }) };
    db.from.mockImplementation(table => table === 'customer_support_threads' ? {
      upsert: async () => ({}),
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { session_id: thread } }) }) })
    } : {
      upsert: () => ({ select: async () => {
        if (inserted) return { data: [] };
        inserted = true;
        return { data: [ownMessage] };
      } }),
      select: () => lookup,
      update: fields => {
        const query = { eq: () => { saved = { ...saved, ...fields }; return query; } };
        return query;
      }
    });
    const send = () => sendMessage(request('POST', { id: messageId, message: 'Salom' }));

    const first = await send();
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ message: ownMessage, forwarded: false });
    expect(saved.telegram_message_id).toBeNull();

    const retry = await send();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ message: ownMessage, forwarded: true });
    expect(saved.telegram_message_id).toBe(91);

    const replay = await send();
    expect(await replay.json()).toEqual({ message: ownMessage });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('publishes announcements only with admin authorization', async () => {
    const announcement = { id: messageId, kind: 'sale', title: ' Aksiya ', body: ' Bugun ' };
    const forbidden = await publish(request('POST', announcement));
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get('Cache-Control')).toBe('no-store');
    expect(db.rpc).not.toHaveBeenCalled();

    admin.mockResolvedValue({ userId: 'admin-a', email: 'admin@example.invalid' });
    db.rpc.mockResolvedValue({ data: 'published' });
    expect((await publish(request('POST', announcement))).status).toBe(201);
    expect(db.rpc).toHaveBeenCalledWith('publish_customer_announcement', {
      p_id: messageId, p_kind: 'sale', p_product_id: null, p_title: 'Aksiya', p_body: 'Bugun',
      p_admin_id: 'admin-a', p_admin_email: 'admin@example.invalid'
    });
  });

  it('reports the bonus debt that blocked account deletion', async () => {
    vi.stubEnv('AILEM_STAGING_ACCOUNT_SETTINGS', '1');
    db.rpc.mockResolvedValue({ data: { result: 'bonus_debt' } });
    const response = await deleteAccount(new Request('http://localhost/test', {
      method: 'DELETE', headers: { Authorization: 'Bearer fixture' }
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'BONUS_DEBT' });
    expect(db.rpc).toHaveBeenCalledWith('delete_staging_customer_account', { p_user_id: userId });
  });
});
