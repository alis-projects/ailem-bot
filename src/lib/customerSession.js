// Server-verified customer session (server-only).
//
// Customers sign in through Telegram; /api/auth/telegram/callback verifies
// Telegram's answer and then issues this session as an httpOnly cookie:
//   base64url(JSON {v, uid, tid, iat, exp}) + "." + base64url(HMAC-SHA256)
// keyed with CUSTOMER_SESSION_SECRET (runtime env, >= 32 chars). The browser
// cannot read or forge it; server routes (e.g. /api/orders) take the buyer's
// identity from it instead of from ids in the request body. Mobile Bearer
// sessions use the same signing key and also require an active database row.
import crypto from 'crypto';
import { readCookie, UUID_RE } from './http/request';

export const SESSION_COOKIE = 'ailem_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
export const MOBILE_SESSION_TTL_SECONDS = 24 * 60 * 60;
const MIN_SECRET_LENGTH = 32;

export function getSessionSecret() {
  const s = process.env.CUSTOMER_SESSION_SECRET;
  return typeof s === 'string' && s.length >= MIN_SECRET_LENGTH ? s : null;
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const mac = (data, secret) => crypto.createHmac('sha256', secret).update(data).digest();

export function signClaims(claims, secret) {
  if (!secret) throw new Error('customer session secret is not configured');
  const payload = b64url(JSON.stringify(claims));
  return `${payload}.${b64url(mac(payload, secret))}`;
}

export function signSession({ uid, tid }, secret, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  return signClaims({ v: 1, uid: String(uid), tid: String(tid), iat, exp: iat + SESSION_TTL_SECONDS }, secret);
}

export function signBearerSession({ uid, tid, sid }, secret, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  return signClaims({ v: 2, uid: String(uid), tid: String(tid), sid, iat, exp: iat + MOBILE_SESSION_TTL_SECONDS }, secret);
}

export function signGoogleBearerSession({ uid, sub, sid }, secret, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  return signClaims({ v: 3, uid, sub, sid, iat, exp: iat + MOBILE_SESSION_TTL_SECONDS }, secret);
}

// Signature and expiry only: the caller checks what the claims are for (v).
export function readSignedClaims(token, secret, now = Date.now()) {
  if (!secret || typeof token !== 'string' || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = mac(parts[0], secret);
  let given;
  try {
    given = Buffer.from(parts[1], 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  let p;
  try {
    p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!Number.isInteger(p?.exp)) return null;
  if (p.exp <= Math.floor(now / 1000)) return null;
  return p;
}

// Legacy browser cookies expire as before and cannot be used as Bearer tokens.
export function verifySession(token, secret, now = Date.now()) {
  const p = readSignedClaims(token, secret, now);
  return p?.v === 1 && typeof p.uid === 'string' && typeof p.tid === 'string' ? { uid: p.uid, tid: p.tid } : null;
}

export function verifyBearerSession(request, secret, now = Date.now()) {
  const header = request.headers.get('authorization') || '';
  const token = /^Bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header)?.[1];
  const p = readSignedClaims(token, secret, now);
  if (!p || !UUID_RE.test(p.uid) || typeof p.sid !== 'string' || !UUID_RE.test(p.sid)) return null;
  if (p.v === 2 && typeof p.tid === 'string') return { uid: p.uid, tid: p.tid, sid: p.sid };
  if (p.v === 3 && typeof p.sub === 'string' && p.sub.length > 0) {
    return { uid: p.uid, googleSubject: p.sub, sid: p.sid };
  }
  return null;
}

// Cookie attributes. Secure behind HTTPS (Caddy sets x-forwarded-proto).
export function sessionCookieOptions(request, maxAge = SESSION_TTL_SECONDS) {
  const proto = request.headers.get('x-forwarded-proto') || new URL(request.url).protocol.replace(':', '');
  return { httpOnly: true, secure: proto === 'https', sameSite: 'lax', path: '/', maxAge };
}

export function readSessionToken(request) {
  return readCookie(request, SESSION_COOKIE);
}

// Resolve the signed-in customer: valid token AND the users row still has the
// same Telegram id. Returns the users row or null.
export async function getSessionUser(request, supabase) {
  const secret = getSessionSecret();
  // An explicit Authorization header selects the mobile transport. An invalid
  // header never switches the request to a different customer from a cookie.
  if (request.headers.has('authorization')) {
    const claims = verifyBearerSession(request, secret);
    if (!claims) return null;
    const { data, error } = await supabase.rpc('read_customer_mobile_session', {
      p_id: claims.sid,
      p_user_id: claims.uid
    });
    if (error) throw error;
    if (!data) return null;
    if (claims.googleSubject !== undefined) {
      return data.google_subject === claims.googleSubject ? data : null;
    }
    return String(data.telegram_id) === claims.tid ? data : null;
  }

  const claims = verifySession(readSessionToken(request), secret);
  if (!claims) return null;
  const { data, error } = await supabase
    .from('users')
    .select('id, name, phone, telegram_id, bonus_points')
    .eq('id', claims.uid)
    .maybeSingle();
  if (error) throw error;
  if (!data || String(data.telegram_id) !== claims.tid) return null;
  return data;
}
