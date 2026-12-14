import { expect, it } from 'vitest';
import { pushMessage, stagingPushEnabled } from '../lib/stagingPush.mjs';

it('requires an explicitly enabled local staging database', () => {
  const local = 'http://127.0.0.1:55721';
  const flags = { AILEM_STAGING_PUSH: '1', AILEM_STAGING_PUSH_DB_URL: local };
  expect(stagingPushEnabled({ ...flags, NEXT_PUBLIC_SUPABASE_URL: local })).toBe(true);
  expect(stagingPushEnabled({ ...flags, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' })).toBe(false);
  const remote = 'https://project.supabase.co';
  expect(stagingPushEnabled({ ...flags, AILEM_STAGING_PUSH_DB_URL: remote, NEXT_PUBLIC_SUPABASE_URL: remote })).toBe(false);
  expect(stagingPushEnabled({ ...flags, AILEM_STAGING_PUSH: '0', NEXT_PUBLIC_SUPABASE_URL: local })).toBe(false);
});

it('uses a visible, collapsible alert with an inbox ID and no customer content', () => {
  const noticeId = 'chat:7';
  const payload = pushMessage({
    fid: 'test-fid', notice_id: noticeId, kind: 'chat', body: 'sensitive chat text', user_id: 'customer'
  });
  expect(payload.data).toEqual({ noticeId });
  expect(payload.notification.title).toBe('Yordam xizmatidan yangi javob');
  expect(payload.apns.headers).toMatchObject({ 'apns-push-type': 'alert', 'apns-collapse-id': noticeId });
  expect(payload.android.notification).toEqual({ tag: noticeId });
  expect(JSON.stringify(payload)).not.toContain('sensitive chat text');
  expect(JSON.stringify(payload)).not.toContain('customer');
});
