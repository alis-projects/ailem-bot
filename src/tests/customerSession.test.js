// @vitest-environment node
// Server-verified customer session (src/lib/customerSession.js) and logout.
// Issued by /api/auth/telegram/callback: telegramWebLogin.test.js
import { describe, expect, test } from 'vitest';
import { SESSION_COOKIE, signSession, verifySession, readSessionToken, getSessionSecret } from '../lib/customerSession';

import { POST as logout } from '../../app/api/auth/logout/route';

const SECRET = 's'.repeat(40);

describe('customer session token', () => {
  test('round-trips and rejects tampering, other secrets and expiry', () => {
    const t = signSession({ uid: 'u1', tid: '42' }, SECRET);
    expect(verifySession(t, SECRET)).toEqual({ uid: 'u1', tid: '42' });
    const [p, s] = t.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ v: 1, uid: 'u2', tid: '42', iat: 1, exp: 9e9 })).toString('base64url');
    expect(verifySession(`${forgedPayload}.${s}`, SECRET)).toBeNull();
    expect(verifySession(`${p}.${s.slice(0, -2)}AA`, SECRET)).toBeNull();
    expect(verifySession(t, 'x'.repeat(40))).toBeNull();
    expect(verifySession(t, SECRET, Date.now() + 31 * 24 * 3600 * 1000)).toBeNull();
    for (const bad of [null, '', 'a', 'a.b.c', '.', `${p}.`]) expect(verifySession(bad, SECRET)).toBeNull();
  });

  test('secret must be configured and at least 32 characters', () => {
    process.env.CUSTOMER_SESSION_SECRET = 'short';
    expect(getSessionSecret()).toBeNull();
    process.env.CUSTOMER_SESSION_SECRET = SECRET;
    expect(getSessionSecret()).toBe(SECRET);
  });

  test('reads the cookie from the request header', () => {
    const req = new Request('http://localhost/', { headers: { cookie: `a=1; ${SESSION_COOKIE}=tok%2Ben; b=2` } });
    expect(readSessionToken(req)).toBe('tok+en');
  });
});

test('logout clears the cookie', async () => {
  const res = await logout(new Request('https://www.ailem.uz/api/auth/logout', { method: 'POST' }));
  expect(res.headers.getSetCookie()[0]).toMatch(new RegExp(`^${SESSION_COOKIE}=;.*Max-Age=0`, 'i'));
});
