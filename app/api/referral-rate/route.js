import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';
import { rateLimit } from '../../../src/lib/rate-limit';
import { readAppliedReferralRate } from '../../../src/lib/referralRate';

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
    const rate = await readAppliedReferralRate(supabase);
    return NextResponse.json({ rate, enabled: rate > 0 }, { headers: NO_STORE });
  } catch (err) {
    console.error('referral-rate: settings not read:', err?.message || err);
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE });
  }
}
