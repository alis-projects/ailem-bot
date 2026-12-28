// Ends the customer session for the selected transport.
import { NextResponse } from 'next/server';
import { getSessionSecret, SESSION_COOKIE, sessionCookieOptions, verifyBearerSession } from '../../../../src/lib/customerSession';
import { SIGNED_IN_COOKIE } from '../../../../src/utils/signedInMarker';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';

const mobileJson = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function revokeMobileSession(request) {
  const secret = getSessionSecret();
  if (!secret) return mobileJson({ error: 'LOGOUT_UNAVAILABLE' }, 503);
  const claims = verifyBearerSession(request, secret);
  if (!claims) return mobileJson({ error: 'SESSION_REQUIRED' }, 401);

  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const { error } = await supabase.from('customer_mobile_sessions')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', claims.sid)
      .eq('user_id', claims.uid)
      .is('revoked_at', null);
    if (error) throw error;
    return mobileJson({ ok: true });
  } catch (error) {
    console.error('Mobile logout failed:', error?.code || error?.name || 'unknown');
    return mobileJson({ error: 'LOGOUT_UNAVAILABLE' }, 503);
  }
}

export async function POST(request) {
  if (request.headers.has('authorization')) return revokeMobileSession(request);

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, '', sessionCookieOptions(request, 0));
  response.cookies.set(SIGNED_IN_COOKIE, '', { ...sessionCookieOptions(request, 0), httpOnly: false });
  return response;
}
