// The buyer gives up an unpaid order, so that another one can be placed.
//   POST /api/orders/cancel { ref }   ref: order number or id
//     Buyer: the session's own order, or header x-order-token (guests)
//     -> 200 { status }                       closed now, or closed already
//     -> 409 PAYMENT_IN_PROGRESS              Payme / Click has started on it
//     -> 409 ORDER_NOT_CANCELLABLE + status   paid or processed
//     -> 404 NOT_FOUND                        unknown, or someone else's order
// The decision and the change are one transaction in the database
// (supabase-migrations/add-customer-cart-and-cancel.sql).
import { NextResponse } from 'next/server';
import { UUID_RE } from '../../../../src/lib/http/request';
import { jsonError } from '../../../../src/lib/http/response';
import { getAdminDb } from '../../../../src/lib/http/auth';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { getSessionUser } from '../../../../src/lib/customerSession';
import { ORDER_REF_RE } from '../../../../src/lib/selfService';
import { statusTokenMatches } from '../../../../src/lib/orderStatusToken';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const fail = (code, status, body) => jsonError(code, status, { headers: NO_STORE, body });

export async function POST(request) {
  const { success } = rateLimit(request, { maxRequests: 10, windowMs: 60_000, bucket: 'order-cancel' });
  if (!success) return fail('RATE_LIMITED', 429);
  const body = await request.json().catch(() => null);
  const ref = typeof body?.ref === 'string' ? body.ref : '';
  if (!ORDER_REF_RE.test(ref)) return fail('NOT_FOUND', 404);

  try {
    const supabase = getAdminDb({ noStore: true });
    const { data: order, error } = await supabase.from('orders')
      .select('id, user_id, status_token_hash')
      .eq(UUID_RE.test(ref) ? 'id' : 'order_number', ref).maybeSingle();
    if (error) throw error;
    if (!order) return fail('NOT_FOUND', 404);

    if (!statusTokenMatches(request.headers.get('x-order-token'), order.status_token_hash)) {
      const user = await getSessionUser(request, supabase);
      if (!user || String(order.user_id) !== String(user.id)) return fail('NOT_FOUND', 404);
    }

    const { data, error: cancelError } = await supabase
      .rpc('cancel_unpaid_customer_order', { p_order_id: String(order.id) });
    if (cancelError) throw cancelError;
    switch (data?.result) {
      case 'cancelled':
      case 'already_closed':
        return NextResponse.json({ status: data.status }, { headers: NO_STORE });
      case 'payment_in_progress':
        return fail('PAYMENT_IN_PROGRESS', 409, { status: data.status });
      case 'not_cancellable':
        return fail('ORDER_NOT_CANCELLABLE', 409, { status: data.status });
      case 'not_found':
        return fail('NOT_FOUND', 404);
      default:
        throw new Error('Unexpected cancel result');
    }
  } catch (e) {
    console.error('orders/cancel: POST failed', e?.code || e?.message);
    return fail('SERVER_ERROR', 500);
  }
}
