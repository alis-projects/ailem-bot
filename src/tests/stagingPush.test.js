import { expect, it } from 'vitest';
import { pushMessage, pushPreferenceFields, stagingPushEnabled } from '../lib/stagingPush.mjs';
import { stagingStockAlertsEnabled } from '../lib/stagingStockAlerts';

it('requires an explicitly enabled local staging database', () => {
  const local = 'http://127.0.0.1:55721';
  const flags = { AILEM_STAGING_PUSH: '1', AILEM_STAGING_PUSH_DB_URL: local };
  expect(stagingPushEnabled({ ...flags, NEXT_PUBLIC_SUPABASE_URL: local })).toBe(true);
  expect(stagingPushEnabled({ ...flags, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' })).toBe(false);
  const remote = 'https://project.supabase.co';
  expect(stagingPushEnabled({ ...flags, AILEM_STAGING_PUSH_DB_URL: remote, NEXT_PUBLIC_SUPABASE_URL: remote })).toBe(false);
  expect(stagingPushEnabled({ ...flags, AILEM_STAGING_PUSH: '0', NEXT_PUBLIC_SUPABASE_URL: local })).toBe(false);
});

it('only enables stock alerts for the designated staging database', () => {
  const active = {
    AILEM_STAGING_STOCK_ALERTS: '1',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:55721'
  };
  expect(stagingStockAlertsEnabled(active)).toBe(true);
  expect(stagingStockAlertsEnabled({ ...active, AILEM_STAGING_STOCK_ALERTS: '0' })).toBe(false);
  expect(stagingStockAlertsEnabled({ ...active, NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co' })).toBe(false);
});

it('sends stock alerts only under the dedicated push preference', () => {
  const noticeId = 'stock_alert:072611ff-7be1-486c-b32e-fe6a59c8c442';
  const payload = pushMessage({ fid: 'fixture', kind: 'stock_alert', notice_id: noticeId }, 600);
  expect(pushPreferenceFields.stock_alert).toBe('stock_since');
  expect(payload.notification.title).toBe('Mahsulot yana omborda');
  expect(payload.data).toEqual({ noticeId });
  expect(payload.android.notification.tag).toBe(noticeId);
});

it('uses a visible, collapsible alert with an inbox ID and no customer content', () => {
  const noticeId = 'chat:7';
  const payload = pushMessage({
    fid: 'test-fid', notice_id: noticeId, kind: 'chat', body: 'sensitive chat text', user_id: 'customer'
  }, 17, 1_800_000_000_000);
  expect(payload.data).toEqual({ noticeId });
  expect(payload.notification.title).toBe('Yordam xizmatidan yangi javob');
  expect(payload.apns.headers).toMatchObject({ 'apns-push-type': 'alert', 'apns-collapse-id': noticeId });
  expect(payload.android.notification).toEqual({ tag: noticeId });
  expect(payload.android.ttl).toBe('17s');
  expect(payload.apns.headers['apns-expiration']).toBe('1800000017');
  expect(JSON.stringify(payload)).not.toContain('sensitive chat text');
  expect(JSON.stringify(payload)).not.toContain('customer');
});
