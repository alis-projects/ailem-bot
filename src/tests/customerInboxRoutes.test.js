import { beforeEach, describe, expect, it, vi } from 'vitest';

const { admin, customer, db } = vi.hoisted(() => ({
  admin: vi.fn(), customer: vi.fn(), db: { from: vi.fn(), rpc: vi.fn() }
}));
vi.mock('../lib/adminAuth', () => ({ checkAdmin: admin }));
vi.mock('../lib/customerSession', () => ({ getSessionUser: customer }));
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: () => db }));

import { GET as readInbox, PATCH as updateInbox } from '../../app/api/me/notifications/route';
import { GET as readChat, POST as sendMessage } from '../../app/api/me/support/route';
import { POST as publish } from '../../app/api/admin/announcements/route';

const userId = 'customer-a';
const messageId = '00000000-0000-4000-8000-000000000001';
const request = (method, body) => new Request('http://localhost/test', {
  method,
  ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
});

beforeEach(() => {
  vi.resetAllMocks();
  admin.mockResolvedValue({ status: 403 });
  customer.mockResolvedValue({ id: userId });
});

describe('the notification inbox', () => {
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
});
