import { describe, it, expect } from 'vitest';
import { newSupportToken, readSupportToken, sessionIdFromToken, UUID_RE, SUPPORT_COOKIE } from '../lib/supportSession';

const req = (cookie) => new Request('http://localhost/api/support/messages', { headers: cookie ? { cookie } : {} });

describe('support chat identity', () => {
  it('derives a stable UUID-shaped dialog id from the cookie secret', () => {
    const t = newSupportToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const id = sessionIdFromToken(t);
    expect(id).toMatch(UUID_RE);
    expect(sessionIdFromToken(t)).toBe(id);
    expect(sessionIdFromToken(newSupportToken())).not.toBe(id);
  });

  it('the dialog id does not reveal the secret', () => {
    const t = newSupportToken();
    expect(sessionIdFromToken(t).replace(/-/g, '')).not.toContain(Buffer.from(t, 'base64url').toString('hex').slice(0, 8));
  });

  it('reads only a well-formed cookie', () => {
    const t = newSupportToken();
    expect(readSupportToken(req(`a=1; ${SUPPORT_COOKIE}=${t}; b=2`))).toBe(t);
    expect(readSupportToken(req(`${SUPPORT_COOKIE}=aaaaaaaa-0000-4000-8000-000000000001`))).toBeNull();
    expect(readSupportToken(req(`${SUPPORT_COOKIE}=short`))).toBeNull();
    expect(readSupportToken(req(''))).toBeNull();
  });
});
