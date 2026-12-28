// Sign-in on the website through Telegram (OpenID Connect, authorization code
// with PKCE). Server-only.
//
//   /api/auth/telegram/start     keeps the attempt in a cookie, opens Telegram
//   /api/auth/telegram/callback  Telegram returns with a one-time code; the
//                                server exchanges it and starts the session
//
// The attempt cookie ties the answer to the browser that asked: a link with
// somebody else's code signs nobody in.
import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSessionSecret, readSignedClaims, sessionCookieOptions, signClaims } from './customerSession';
import { readCookie } from './http/request';
import { getTelegramAppClientId } from './telegramAppIdentity';
import { timingSafeEqualText } from './timingSafeEqualText';
import { loginReturnPage } from '../utils/navigation';

const TELEGRAM = 'https://oauth.telegram.org';
// bot_access: the bot may write to the customer about their orders
const SCOPE = 'openid profile telegram:bot_access';
const ATTEMPT_KIND = 'telegram-login';
const ATTEMPT_SECONDS = 10 * 60;

// null when sign-in is not configured
export function getTelegramWebLogin() {
  const clientId = getTelegramAppClientId();
  const clientSecret = process.env.TELEGRAM_OIDC_CLIENT_SECRET;
  const sessionSecret = getSessionSecret();
  return clientId && clientSecret && sessionSecret ? { clientId, clientSecret, sessionSecret } : null;
}

const attemptCookie = (request, maxAge) => {
  const options = sessionCookieOptions(request, maxAge);
  return { name: `${options.secure ? '__Host-' : ''}ailem_login`, options };
};
// Registered in BotFather, so it never follows the Host header
const site = () => new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://www.ailem.uz');
const redirectUri = () => `${site().origin}/api/auth/telegram/callback`;

// The attempt cookie must be set where Telegram returns to. -> the address to
// open first, or null
export function startOnSite(request, returnTo) {
  if (request.headers.get('host')?.toLowerCase() === site().host) return null;
  return `${site().origin}/api/auth/telegram/start?${new URLSearchParams({ returnTo })}`;
}

export function redirectTo(location) {
  return new NextResponse(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

// error: cancelled | expired | failed | unavailable | busy (LoginPage.jsx)
export function backToLogin(error, returnTo) {
  const page = loginReturnPage(returnTo);
  return redirectTo(`/login?${new URLSearchParams({ error, ...(page !== 'home' && { returnTo: page }) })}`);
}

export function startAttempt(request, { clientId, sessionSecret }, returnTo) {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const response = redirectTo(`${TELEGRAM}/auth?${new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    scope: SCOPE,
    redirect_uri: redirectUri(),
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256'
  })}`);
  const { name, options } = attemptCookie(request, ATTEMPT_SECONDS);
  const exp = Math.floor(Date.now() / 1000) + ATTEMPT_SECONDS;
  response.cookies.set(name, signClaims({ v: ATTEMPT_KIND, state, verifier, returnTo, exp }, sessionSecret), options);
  return response;
}

// The attempt this answer belongs to, or null
export function readAttempt(request, { sessionSecret }, state) {
  const attempt = readSignedClaims(readCookie(request, attemptCookie(request).name), sessionSecret);
  return attempt?.v === ATTEMPT_KIND && timingSafeEqualText(attempt.state, state) ? attempt : null;
}

export function endAttempt(request, response) {
  const { name, options } = attemptCookie(request, 0);
  response.cookies.set(name, '', options);
  return response;
}

// -> { idToken } or { error, reason }. reason is for the log: no customer data.
export async function exchangeCode({ clientId, clientSecret }, code, verifier) {
  let response, body;
  try {
    response = await fetch(`${TELEGRAM}/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirectUri(), code_verifier: verifier
      }).toString(),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    });
    if (response.status >= 500) return { error: 'unavailable', reason: `token_${response.status}` };
    body = await response.json();
  } catch {
    return { error: 'unavailable', reason: 'token_unreachable' };
  }
  if (response.ok && typeof body?.id_token === 'string') return { idToken: body.id_token };
  const reason = /^[a-z_]{1,40}$/.test(body?.error) ? body.error : `token_${response.status}`;
  return { error: 'failed', reason };
}
