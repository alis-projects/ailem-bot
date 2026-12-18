import { inboxBody, inboxEndpoint, inboxJson } from '../../../../src/lib/customerInbox';
import { UUID_RE } from '../../../../src/lib/http/request';

export const dynamic = 'force-dynamic';

export const POST = inboxEndpoint('admin-announce', async (request, { supabase, admin }) => {
  const body = await inboxBody(request);
  const { id, kind, productId } = body || {};
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const message = typeof body?.body === 'string' ? body.body.trim() : '';
  if (typeof id !== 'string' || !UUID_RE.test(id) || !['new_product', 'sale'].includes(kind) ||
      (productId != null && (typeof productId !== 'string' || !UUID_RE.test(productId))) ||
      (kind === 'new_product' && !productId) || !title || title.length > 100 || !message || message.length > 500) {
    return inboxJson({ error: 'BAD_REQUEST' }, 400);
  }
  const { data, error } = await supabase.rpc('publish_customer_announcement', {
    p_id: id, p_kind: kind, p_product_id: productId ?? null,
    p_title: title, p_body: message, p_admin_id: admin.userId, p_admin_email: admin.email
  });
  if (error) throw error;
  if (data === 'duplicate') return inboxJson({ error: 'ALREADY_PUBLISHED' }, 409);
  if (data === 'product_unavailable') return inboxJson({ error: 'PRODUCT_UNAVAILABLE' }, 409);
  if (data !== 'published') throw new Error('Unknown publish result');
  return inboxJson({ id }, 201);
}, { admin: true, limit: 20 });
