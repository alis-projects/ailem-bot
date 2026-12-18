import { inboxBody, inboxEndpoint, inboxJson } from '../../../../src/lib/customerInbox';
import { UUID_RE } from '../../../../src/lib/http/request';
import { stagingStockAlertsEnabled } from '../../../../src/lib/stagingStockAlerts';

export const dynamic = 'force-dynamic';

function stagingEndpoint(bucket, handler) {
  const endpoint = inboxEndpoint(bucket, handler);
  return request => stagingStockAlertsEnabled()
    ? endpoint(request)
    : inboxJson({ error: 'NOT_FOUND' }, 404);
}

function pending(supabase, userId) {
  return supabase.from('customer_stock_alerts').select(
    'id, product_id, variant_id, product_name, variant_color, variant_size'
  ).eq('user_id', userId).is('notified_at', null).is('cancelled_at', null);
}

export const GET = stagingEndpoint('stock-alerts-list', async (request, { supabase, customer }) => {
  const productId = new URL(request.url).searchParams.get('productId');
  if (productId !== null && !UUID_RE.test(productId)) return inboxJson({ error: 'BAD_REQUEST' }, 400);
  const query = pending(supabase, customer.id);
  if (productId !== null) query.eq('product_id', productId);
  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) throw error;
  return inboxJson({ subscriptions: data || [] });
});

export const POST = stagingEndpoint('stock-alerts-add', async (request, { supabase, customer }) => {
  const { id, productId, variantId } = (await inboxBody(request)) || {};
  if (![id, productId, variantId].every(value => typeof value === 'string' && UUID_RE.test(value))) {
    return inboxJson({ error: 'BAD_REQUEST' }, 400);
  }

  const { data, error } = await supabase.rpc('subscribe_customer_stock_alert', {
    p_user_id: customer.id, p_id: id, p_product_id: productId, p_variant_id: variantId
  });
  if (error) throw error;
  switch (data?.state) {
    case 'subscribed':
    case 'notified':
    case 'cancelled':
      return inboxJson(data);
    case 'in_stock':
      return inboxJson({ error: 'IN_STOCK' }, 409);
    case 'unavailable':
      return inboxJson({ error: 'PRODUCT_NOT_FOUND' }, 404);
    default:
      return inboxJson({ error: 'RETRY_SUBSCRIPTION' }, 409);
  }
});

export const DELETE = stagingEndpoint('stock-alerts-cancel', async (request, { supabase, customer }) => {
  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UUID_RE.test(id)) return inboxJson({ error: 'BAD_REQUEST' }, 400);
  const { error } = await supabase.from('customer_stock_alerts')
    .update({ cancelled_at: new Date().toISOString() })
    .eq('user_id', customer.id).eq('id', id).is('notified_at', null).is('cancelled_at', null);
  if (error) throw error;
  return inboxJson({ ok: true });
});
