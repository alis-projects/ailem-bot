// The signed-in customer's own orders (server-verified session cookie).
//   GET /api/me/orders -> 200 { orders } | 401
//   Only for the customer the page shows, header X-Ailem-Customer
//   (src/lib/http/customerOwner.js): 409 CUSTOMER_CHANGED, 400 CUSTOMER_REQUIRED
import { NextResponse } from 'next/server';
import { withCustomer } from '../../../../src/lib/http/auth';
import { wrongCustomer } from '../../../../src/lib/http/customerOwner';
import { jsonError } from '../../../../src/lib/http/response';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { ownerOrder } from '../../../../src/lib/selfService';

export const dynamic = 'force-dynamic';

// Per minute: by account, and a ceiling by address before the session is read.
const LIMIT = 60;
const ADDRESS_LIMIT = 600;

const loadOrders = withCustomer(async (request, { supabase, customer }) => {
  const { success } = rateLimit(request, { bucket: 'me-orders', maxRequests: LIMIT, windowMs: 60_000, subject: customer.id });
  if (!success) return jsonError('RATE_LIMITED', 429);
  const wrong = wrongCustomer(request, customer);
  if (wrong) return jsonError(wrong.code, wrong.status, { body: { message: wrong.message } });
  const { data, error } = await supabase.from('orders').select('*')
    .eq('user_id', String(customer.id)).order('created_at', { ascending: false });
  if (error) throw error;
  return NextResponse.json({ orders: (data || []).map(ownerOrder) });
});

export async function GET(request) {
  const { success } = rateLimit(request, { bucket: 'me-orders-address', maxRequests: ADDRESS_LIMIT, windowMs: 60_000 });
  if (!success) return jsonError('RATE_LIMITED', 429);
  try {
    return await loadOrders(request);
  } catch (e) {
    console.error('me/orders: GET failed', e);
    return jsonError('SERVER_ERROR', 500);
  }
}
