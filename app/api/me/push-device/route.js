import { getSessionSecret, verifyBearerSession } from '../../../../src/lib/customerSession';
import { inboxBody, inboxEndpoint, inboxJson } from '../../../../src/lib/customerInbox';
import { UUID_RE } from '../../../../src/lib/http/request';
import { stagingPushEnabled } from '../../../../src/lib/stagingPush.mjs';
import { stagingStockAlertsEnabled } from '../../../../src/lib/stagingStockAlerts';

export const dynamic = 'force-dynamic';

const register = inboxEndpoint('staging-push-device', async (request, { supabase, customer }) => {
  const session = verifyBearerSession(request, getSessionSecret());
  if (!session || session.uid !== customer.id) return inboxJson({ error: 'SESSION_REQUIRED' }, 401);

  const body = await inboxBody(request);
  const { id, fid, orders, reviews, marketing, stock } = body || {};
  if (typeof id !== 'string' || !UUID_RE.test(id) ||
      (fid !== null && (typeof fid !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(fid))) ||
      ![orders, reviews, marketing].every(value => typeof value === 'boolean') ||
      (stock !== undefined && typeof stock !== 'boolean')) {
    return inboxJson({ error: 'BAD_REQUEST' }, 400);
  }

  const withStock = stagingStockAlertsEnabled() && typeof stock === 'boolean';
  const rpc = withStock ? 'save_customer_push_device_with_stock' : 'save_customer_push_device';
  const { data, error } = await supabase.rpc(rpc, {
    p_id: id, p_uid: session.uid, p_sid: session.sid, p_fid: fid,
    p_orders: orders, p_reviews: reviews, p_marketing: marketing,
    ...(withStock ? { p_stock: stock } : {})
  });
  if (error) throw error;
  if (!data) return inboxJson({ error: 'SESSION_REQUIRED' }, 401);
  return inboxJson({ ok: true });
}, { limit: 25, requiresInbox: false });

export async function PUT(request) {
  if (!stagingPushEnabled()) return inboxJson({ error: 'NOT_FOUND' }, 404);
  return register(request);
}
