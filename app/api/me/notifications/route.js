import { inboxBody, inboxEndpoint, inboxJson } from '../../../../src/lib/customerInbox';
import { stagingStockAlertsEnabled } from '../../../../src/lib/stagingStockAlerts';

export const dynamic = 'force-dynamic';

async function readInbox(supabase, userId) {
  const rpc = stagingStockAlertsEnabled()
    ? 'read_customer_inbox_with_stock_alerts'
    : 'read_customer_notification_inbox';
  const { data, error } = await supabase.rpc(rpc, { p_user_id: userId });
  if (error) throw error;
  return data || [];
}

export const GET = inboxEndpoint('customer-inbox-read', async (_request, { supabase, customer }) => {
  const [notifications, settings] = await Promise.all([
    readInbox(supabase, customer.id),
    supabase.from('customer_inbox_preferences').select('marketing_enabled').eq('user_id', customer.id).maybeSingle()
  ]);
  if (settings.error) throw settings.error;
  return inboxJson({ notifications, marketingEnabled: settings.data?.marketing_enabled ?? true });
});

export const PATCH = inboxEndpoint('customer-inbox-update', async (request, { supabase, customer }) => {
  const body = await inboxBody(request);
  if (typeof body?.marketingEnabled === 'boolean' && body.readId === undefined) {
    const { error } = await supabase.from('customer_inbox_preferences')
      .upsert({ user_id: customer.id, marketing_enabled: body.marketingEnabled }, { onConflict: 'user_id' });
    if (error) throw error;
    return inboxJson({ marketingEnabled: body.marketingEnabled });
  }
  if (body?.marketingEnabled !== undefined || typeof body?.readId !== 'string' ||
      !/^(order|review|chat|announcement|stock_alert):[a-f0-9-]{1,70}$/i.test(body.readId)) {
    return inboxJson({ error: 'BAD_REQUEST' }, 400);
  }

  const notifications = await readInbox(supabase, customer.id);
  if (!notifications.some(row => row.id === body.readId)) return inboxJson({ error: 'NOT_FOUND' }, 404);
  const { error } = await supabase.from('customer_inbox_reads').upsert({
    user_id: customer.id, notification_id: body.readId
  }, { onConflict: 'user_id,notification_id', ignoreDuplicates: true });
  if (error) throw error;
  return inboxJson({ readId: body.readId });
});
