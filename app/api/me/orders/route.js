// The signed-in customer's own orders (server-verified session cookie).
//   GET /api/me/orders -> 200 { orders } | 401
import { NextResponse } from 'next/server';
import { withCustomer } from '../../../../src/lib/http/auth';
import { jsonError } from '../../../../src/lib/http/response';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { ownerOrder } from '../../../../src/lib/selfService';

export const dynamic = 'force-dynamic';

const loadOrders = withCustomer(async (_request, { supabase, customer }) => {
  const { data, error } = await supabase.from('orders').select('*')
    .eq('user_id', String(customer.id)).order('created_at', { ascending: false });
  if (error) throw error;
  return NextResponse.json({ orders: (data || []).map(ownerOrder) });
});

export async function GET(request) {
  const { success } = rateLimit(request, { maxRequests: 60, windowMs: 60_000 });
  if (!success) return jsonError('RATE_LIMITED', 429);
  try {
    return await loadOrders(request);
  } catch (e) {
    console.error('me/orders: GET failed', e);
    return jsonError('SERVER_ERROR', 500);
  }
}
