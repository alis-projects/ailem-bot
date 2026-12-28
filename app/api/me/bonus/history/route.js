import { NextResponse } from 'next/server';
import { withCustomer } from '../../../../../src/lib/http/auth';
import { jsonError } from '../../../../../src/lib/http/response';
import { readBonusBalance } from '../../../../../src/lib/orderRequest';
import { rateLimit } from '../../../../../src/lib/rate-limit';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const pageSize = 30;
const maxLedgerId = 9223372036854775807n;
const orderReference = /^(?:[A-Za-z0-9-]{6,64})$/;

const loadHistory = withCustomer(async (request, { supabase, customer }) => {
  const cursor = new URL(request.url).searchParams.get('before');
  if (cursor !== null && (!/^[1-9][0-9]{0,18}$/.test(cursor) || BigInt(cursor) > maxLedgerId)) {
    return jsonError('BAD_CURSOR', 400, { headers });
  }

  let history = supabase.from('bonus_history').select('id::text,order_id,kind,amount,created_at')
    .eq('user_id', customer.id).order('id', { ascending: false }).limit(pageSize + 1);
  if (cursor !== null) history = history.lt('id', cursor);
  const [{ data: rows, error }, balance] = await Promise.all([history, readBonusBalance(supabase, customer)]);
  if (error) throw error;

  const page = rows.slice(0, pageSize);
  const orderIds = [...new Set(page.map(row => row.order_id).filter(Boolean))];
  const ordersById = new Map();
  if (orderIds.length > 0) {
    const orders = await supabase.from('orders').select('id,order_number,bonus_reservation')
      .eq('user_id', String(customer.id)).in('id', orderIds);
    if (orders.error) throw orders.error;
    for (const order of orders.data) ordersById.set(String(order.id), order);
  }

  const entries = page.map(row => {
    const order = ordersById.get(row.order_id);
    return {
      id: row.id,
      // Payment finalizes the same debit, so it changes the label without adding a second entry.
      kind: row.kind === 'bonus_reserved' && order?.bonus_reservation === 'spent' ? 'bonus_spent' : row.kind,
      amount: row.amount,
      createdAt: row.created_at,
      orderNumber: order?.order_number && orderReference.test(order.order_number) ? order.order_number : null,
    };
  });
  const nextCursor = rows.length > pageSize ? page.at(-1).id : null;
  return NextResponse.json({ balance, entries, nextCursor }, { headers });
}, {
  noStore: true,
  onMissing: () => jsonError('SESSION_REQUIRED', 401, { headers }),
});

export async function GET(request) {
  const { success } = rateLimit(request, { maxRequests: 60, windowMs: 60_000, bucket: 'me-bonus-history' });
  if (!success) return jsonError('RATE_LIMITED', 429, { headers });
  try {
    return await loadHistory(request);
  } catch (error) {
    console.error('me/bonus/history: read failed', error?.code || error?.name);
    return jsonError('UNAVAILABLE', 503, { headers });
  }
}
