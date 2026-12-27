import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { timingSafeEqualText } from '../../../../src/lib/timingSafeEqualText';
import { SESSION_COOKIE, getSessionSecret, sessionCookieOptions, signSession } from '../../../../src/lib/customerSession';
import { referralCount } from '../../../../src/lib/selfService';
import { saveTelegramCustomer, toMobileCustomer } from '../../../../src/lib/telegramCustomer';

export async function POST(request) {
  // Rate limit: 10 login attempts per minute
  const { success: withinLimit } = rateLimit(request, { bucket: 'telegram-login', maxRequests: 10, windowMs: 60_000 });
  if (!withinLimit) {
    return NextResponse.json({ error: 'Too many login attempts' }, { status: 429 });
  }

  try {
    const body = await request.json();
    const { id, first_name, last_name, username, photo_url, auth_date, hash } = body;

    if (!id || !hash || !auth_date) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // Reject if auth_date is older than 24 hours
    const now = Math.floor(Date.now() / 1000);
    if (now - auth_date > 86400) {
      return NextResponse.json({ error: 'Auth data expired' }, { status: 401 });
    }

    // Verify HMAC-SHA256 hash per Telegram Login Widget docs
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) {
      return NextResponse.json({ error: 'Bot token not configured' }, { status: 500 });
    }

    const secretKey = crypto.createHash('sha256').update(botToken).digest();

    // Build data-check-string: alphabetically sorted key=value pairs (excluding hash)
    const checkData = Object.entries(body)
      .filter(([key]) => key !== 'hash')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');

    const hmac = crypto.createHmac('sha256', secretKey).update(checkData).digest('hex');

    if (!timingSafeEqualText(hmac, hash)) {
      return NextResponse.json({ error: 'Invalid hash' }, { status: 401 });
    }

    // Auth verified — upsert user in Supabase
    const supabaseAdmin = createServerSupabaseClient();
    const dbUser = await saveTelegramCustomer(supabaseAdmin, { id, first_name, last_name, username, photo_url });
    if (!dbUser) {
      return NextResponse.json({ error: 'Failed to create user' }, { status: 500 });
    }
    const appUser = toMobileCustomer({ ...dbUser, referrals: await referralCount(supabaseAdmin, dbUser.referral_code) });

    // Server-verified session for routes that act on the buyer's behalf
    // (checkout, bonus use). Without the secret, login still returns the user
    // but checkout treats them as signed out (SESSION_REQUIRED).
    const response = NextResponse.json({ user: appUser });
    const secret = getSessionSecret();
    if (secret) {
      response.cookies.set(SESSION_COOKIE, signSession({ uid: dbUser.id, tid: dbUser.telegram_id }, secret), sessionCookieOptions(request));
    } else {
      console.error('CUSTOMER_SESSION_SECRET is not configured: no customer session issued');
    }
    return response;
  } catch (error) {
    console.error('Telegram login error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
