// Status of one order by its reference (order number or id), for the payment
// status page.
//   GET /api/orders/status?ref=ORD-...   header x-order-token: <token>
//     -> 200 { order, access } | 404
// access = 'owner'  — the buyer's session, on a page that shows the buyer
//                     (src/lib/http/customerOwner.js): the whole order
//          'token'  — the token handed out when the order was created (also
//                     in the Payme return link; works for guests and in
//                     another browser): status, totals, payment method, items;
//                     never the delivery details or the account id
//          'public' — anyone else: only the order number and its status
import { NextResponse } from 'next/server';
import { UUID_RE } from '../../../../src/lib/http/request';
import { wrongCustomer } from '../../../../src/lib/http/customerOwner';
import { jsonError } from '../../../../src/lib/http/response';
import { getAdminDb } from '../../../../src/lib/http/auth';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { getSessionUser } from '../../../../src/lib/customerSession';
import { ORDER_REF_RE, ownerOrder, publicOrder, statusOnlyOrder } from '../../../../src/lib/selfService';
import { statusTokenMatches } from '../../../../src/lib/orderStatusToken';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(request) {
  const { success } = rateLimit(request, { maxRequests: 30, windowMs: 60_000, bucket: 'order-status' });
  if (!success) return jsonError('RATE_LIMITED', 429, { headers: NO_STORE });
  const ref = new URL(request.url).searchParams.get('ref') || '';
  if (!ORDER_REF_RE.test(ref)) return jsonError('NOT_FOUND', 404, { headers: NO_STORE });
  try {
    const supabase = getAdminDb({ noStore: true });
    let q = supabase.from('orders').select('*').limit(1);
    q = UUID_RE.test(ref) ? q.eq('id', ref) : q.eq('order_number', ref);
    const { data, error } = await q.maybeSingle();
    if (error) throw error;
    if (!data) return jsonError('NOT_FOUND', 404, { headers: NO_STORE });

    const user = await getSessionUser(request, supabase).catch(() => null);
    if (user && String(data.user_id) === String(user.id) && !wrongCustomer(request, user)) {
      return NextResponse.json({ order: ownerOrder(data), access: 'owner' }, { headers: NO_STORE });
    }
    if (statusTokenMatches(request.headers.get('x-order-token'), data.status_token_hash)) {
      return NextResponse.json({ order: publicOrder(data), access: 'token' }, { headers: NO_STORE });
    }
    return NextResponse.json({ order: statusOnlyOrder(data), access: 'public' }, { headers: NO_STORE });
  } catch (e) {
    console.error('orders/status: GET failed', e);
    return jsonError('SERVER_ERROR', 500, { headers: NO_STORE });
  }
}
