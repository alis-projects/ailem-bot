import { NextResponse } from 'next/server';
import { withCustomer } from '../../../../src/lib/http/auth';
import { jsonError } from '../../../../src/lib/http/response';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { readAppliedReferralRate } from '../../../../src/lib/referralRate';
import { referralCount } from '../../../../src/lib/selfService';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const failure = (code, status) => jsonError(code, status, { headers });

const readReferrals = withCustomer(async (_request, { supabase, customer }) => {
  const { data: profile, error: profileError } = await supabase.from('users')
    .select('referral_code').eq('id', customer.id).maybeSingle();
  if (profileError) throw profileError;
  if (!profile) return failure('SESSION_REQUIRED', 401);

  const code = profile.referral_code;
  const [invites, rate, { data: earnedBonus, error: totalError }] = await Promise.all([
    referralCount(supabase, code),
    readAppliedReferralRate(supabase),
    supabase.rpc('read_customer_referral_bonus_total', { p_user_id: customer.id })
  ]);
  if (totalError) throw totalError;
  return NextResponse.json({ code, invites, earnedBonus, rate }, { headers });
}, { noStore: true, onMissing: () => failure('SESSION_REQUIRED', 401) });

export async function GET(request) {
  if (process.env.AILEM_STAGING_REFERRALS !== '1' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:55721') {
    return failure('NOT_FOUND', 404);
  }
  const { success } = rateLimit(request, { bucket: 'customer-referrals', maxRequests: 60, windowMs: 60_000 });
  if (!success) return failure('RATE_LIMITED', 429);
  try {
    return await readReferrals(request);
  } catch (error) {
    console.error('Customer referral summary failed:', error?.code || error?.name || 'unknown');
    return failure('REFERRALS_UNAVAILABLE', 503);
  }
}
