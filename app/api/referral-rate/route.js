import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';
import { rateLimit } from '../../../src/lib/rate-limit';
import { appliedReferralRate } from '../../../src/lib/referralRate';

// «Takliflarim»: the referral commission rate the server applies to new
// orders right now — and nothing else from app_settings (bonus_config is
// admin-only: secure-app-settings.sql). Read with the service role, answered
// as { rate, enabled }. Never cached: a change in «Bonus sozlamalari» shows
// on the next page load.
//
//   GET → 200 { rate: 3, enabled: true } | 503 { error: 'unavailable' }
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(request) {
  const { success } = rateLimit(request, { maxRequests: 60, windowMs: 60_000, bucket: 'referral-rate' });
  if (!success) return NextResponse.json({ error: 'too_many_requests' }, { status: 429, headers: NO_STORE });

  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const { data, error } = await supabase.from('app_settings').select('bonus_config').eq('id', 1).maybeSingle();
    if (error) throw error;
    // no settings row → the payment functions read NULL → default, same here
    const rate = appliedReferralRate(data?.bonus_config ?? null);
    return NextResponse.json({ rate, enabled: rate > 0 }, { headers: NO_STORE });
  } catch (err) {
    console.error('referral-rate: settings not read:', err?.message || err);
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE });
  }
}
