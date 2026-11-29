// Support chat identity (server-only).
//
// The visitor's dialog is bound to a random secret in an httpOnly cookie that
// the browser cannot read. The dialog id stored in support_messages.session_id
// is derived from that secret (SHA-256), so knowing a dialog id — the admin
// sees it in Telegram and in the panel — does not let anyone open the dialog.
// The client never chooses the dialog: routes ignore any session_id it sends.
import crypto from 'crypto';

export const SUPPORT_COOKIE = 'ailem_support';
export const SUPPORT_TTL_SECONDS = 180 * 24 * 60 * 60;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;          // 32 random bytes, base64url
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function newSupportToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function readSupportToken(request) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === SUPPORT_COOKIE) {
      const v = decodeURIComponent(part.slice(i + 1).trim());
      return TOKEN_RE.test(v) ? v : null;
    }
  }
  return null;
}

// UUID-shaped (v4 bits) id of the dialog that belongs to `token`
export function sessionIdFromToken(token) {
  const h = crypto.createHash('sha256').update(`ailem-support:${token}`).digest();
  h[6] = (h[6] & 0x0f) | 0x40;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

export function supportCookieOptions(request) {
  const proto = request.headers.get('x-forwarded-proto') || new URL(request.url).protocol.replace(':', '');
  return { httpOnly: true, secure: proto === 'https', sameSite: 'lax', path: '/', maxAge: SUPPORT_TTL_SECONDS };
}
