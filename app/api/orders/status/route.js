// Status of one order by its reference (order number or id), for the payment
// status page.
//   GET /api/orders/status?ref=ORD-... -> 200 { order, access } | 404
// access = 'owner'  — the buyer's session cookie: the whole order
//          'public' — anyone else (also guests): only the order number and
//                     its status — never items, amounts or payment method
// (rollback variant of #45: no status token; strangers stay status-only)
import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { getSessionUser } from '../../../../src/lib/customerSession';
import { statusOnlyOrder } from '../../../../src/lib/selfService';

export const dynamic = 'force-dynamic';

const REF_RE = /^[A-Za-z0-9-]{6,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(request) {
  const { success } = rateLimit(request, { maxRequests: 30, windowMs: 60_000 });
  if (!success) return NextResponse.json({ error: 'RATE_LIMITED' }, { status: 429, headers: NO_STORE });
  const ref = new URL(request.url).searchParams.get('ref') || '';
  if (!REF_RE.test(ref)) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404, headers: NO_STORE });
  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    let q = supabase.from('orders').select('*').limit(1);
    q = UUID_RE.test(ref) ? q.eq('id', ref) : q.eq('order_number', ref);
    const { data, error } = await q.maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404, headers: NO_STORE });
    const user = await getSessionUser(request, supabase).catch(() => null);
    if (user && String(data.user_id) === String(user.id)) {
      const { status_token_hash: _hash, ...own } = data;
      return NextResponse.json({ order: own, access: 'owner' }, { headers: NO_STORE });
    }
    return NextResponse.json({ order: statusOnlyOrder(data), access: 'public' }, { headers: NO_STORE });
  } catch (e) {
    console.error('orders/status: GET failed', e);
    return NextResponse.json({ error: 'SERVER_ERROR' }, { status: 500, headers: NO_STORE });
  }
}
