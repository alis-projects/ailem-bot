import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSessionSecret, MOBILE_SESSION_TTL_SECONDS, signGoogleBearerSession } from '../../../../src/lib/customerSession';
import { getGoogleAppClientId, verifyGoogleAppIdentity } from '../../../../src/lib/googleAppIdentity';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { referralCount } from '../../../../src/lib/selfService';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { toMobileCustomer } from '../../../../src/lib/telegramCustomer';

const json = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request) {
  const { success } = rateLimit(request, { bucket: 'google-app-login', maxRequests: 10, windowMs: 60_000 });
  if (!success) return json({ error: 'TOO_MANY_ATTEMPTS' }, 429);

  const secret = getSessionSecret();
  const clientId = getGoogleAppClientId();
  if (!secret || !clientId) return json({ error: 'MOBILE_LOGIN_UNAVAILABLE' }, 503);

  const body = await request.json().catch(() => null);
  if (typeof body?.idToken !== 'string' || !body.idToken || body.idToken.length > 8192) {
    return json({ error: 'INVALID_REQUEST' }, 400);
  }

  try {
    const identity = await verifyGoogleAppIdentity(body.idToken, clientId);
    if (!identity) return json({ error: 'INVALID_GOOGLE_TOKEN' }, 401);

    const supabase = createServerSupabaseClient({ noStore: true });
    const sid = randomUUID();
    const now = Date.now();
    const expiresAt = Math.floor(now / 1000) + MOBILE_SESSION_TTL_SECONDS;
    const { data: user, error } = await supabase.rpc('create_google_mobile_session', {
      p_id: sid,
      p_proof_hash: identity.proofHash,
      p_expires_at: new Date(expiresAt * 1000).toISOString(),
      p_subject: identity.subject,
      p_name: identity.name,
      p_picture: identity.picture
    });
    if (error) throw error;
    if (!user) {
      console.info('Google app login rejected an already exchanged ID token');
      return json({ error: 'INVALID_GOOGLE_TOKEN' }, 401);
    }

    return json({
      access_token: signGoogleBearerSession({ uid: user.id, sub: identity.subject, sid }, secret, now),
      token_type: 'Bearer',
      expires_in: MOBILE_SESSION_TTL_SECONDS,
      user: toMobileCustomer({ ...user, referrals: await referralCount(supabase, user.referral_code) })
    });
  } catch (error) {
    console.error('Google app login failed:', error?.code || error?.name || 'unknown');
    return json({ error: 'MOBILE_LOGIN_UNAVAILABLE' }, 503);
  }
}
