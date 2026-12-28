import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSessionSecret, MOBILE_SESSION_TTL_SECONDS, signBearerSession } from '../../../../src/lib/customerSession';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { getTelegramAppClientId, verifyTelegramAppIdentity } from '../../../../src/lib/telegramAppIdentity';
import { referralCount } from '../../../../src/lib/selfService';
import { saveTelegramCustomer, toMobileCustomer } from '../../../../src/lib/telegramCustomer';

const json = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request) {
  // By address, which customers of one mobile operator can share
  const { success } = rateLimit(request, { bucket: 'telegram-app-login', maxRequests: 60, windowMs: 60_000 });
  if (!success) return json({ error: 'TOO_MANY_ATTEMPTS' }, 429);

  const secret = getSessionSecret();
  const clientId = getTelegramAppClientId();
  if (!secret || !clientId) return json({ error: 'MOBILE_LOGIN_UNAVAILABLE' }, 503);

  const body = await request.json().catch(() => null);
  if (typeof body?.idToken !== 'string' || !body.idToken || body.idToken.length > 8192) {
    return json({ error: 'INVALID_REQUEST' }, 400);
  }

  try {
    const identity = await verifyTelegramAppIdentity(body.idToken, clientId);
    if (!identity) return json({ error: 'INVALID_TELEGRAM_TOKEN' }, 401);

    if (!identity.verifiedPhone) return json({ error: 'TELEGRAM_PHONE_REQUIRED' }, 403);

    const supabase = createServerSupabaseClient({ noStore: true });
    const sid = randomUUID();
    const now = Date.now();
    const expiry = Math.floor(now / 1000) + MOBILE_SESSION_TTL_SECONDS;
    const { data: claimed, error: claimError } = await supabase.rpc('claim_customer_mobile_session', {
      p_id: sid,
      p_proof_hash: identity.proofHash,
      p_expires_at: new Date(expiry * 1000).toISOString()
    });
    if (claimError) throw claimError;
    if (!claimed) return json({ error: 'INVALID_TELEGRAM_TOKEN' }, 401);

    const user = await saveTelegramCustomer(supabase, { ...identity.profile, phone: identity.verifiedPhone });
    if (!user) return json({ error: 'MOBILE_LOGIN_UNAVAILABLE' }, 503);
    const { error: attachError } = await supabase.from('customer_mobile_sessions')
      .update({ user_id: user.id })
      .eq('id', sid)
      .select('id')
      .single();
    if (attachError) throw attachError;

    return json({
      access_token: signBearerSession({ uid: user.id, tid: user.telegram_id, sid }, secret, now),
      token_type: 'Bearer',
      expires_in: MOBILE_SESSION_TTL_SECONDS,
      user: toMobileCustomer({ ...user, referrals: await referralCount(supabase, user.referral_code) })
    });
  } catch (error) {
    console.error('Telegram app login failed:', error?.code || error?.name || 'unknown');
    return json({ error: 'MOBILE_LOGIN_UNAVAILABLE' }, 503);
  }
}
