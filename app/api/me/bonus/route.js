import { NextResponse } from 'next/server';
import { withCustomer } from '../../../../src/lib/http/auth';
import { jsonError } from '../../../../src/lib/http/response';
import { readBonusBalance } from '../../../../src/lib/orderRequest';
import { rateLimit } from '../../../../src/lib/rate-limit';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const loadBalance = withCustomer(async (_request, { supabase, customer }) => {
  const balance = await readBonusBalance(supabase, customer);
  return NextResponse.json({ balance }, { headers });
}, {
  noStore: true,
  onMissing: () => jsonError('SESSION_REQUIRED', 401, { headers })
});

export async function GET(request) {
  const { success } = rateLimit(request, { maxRequests: 60, windowMs: 60_000, bucket: 'me-bonus' });
  if (!success) return jsonError('RATE_LIMITED', 429, { headers });
  try {
    return await loadBalance(request);
  } catch (error) {
    console.error('me/bonus: read failed', error?.code || error?.name);
    return jsonError('UNAVAILABLE', 503, { headers });
  }
}
