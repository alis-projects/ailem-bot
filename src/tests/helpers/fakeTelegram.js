// Telegram's OpenID Connect server for tests: real signatures and PKCE, codes
// that work once. fetch() to anything else fails.
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';

export const ISSUER = 'https://oauth.telegram.org';
const KEY_ID = 'test-telegram-key';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });

export const signIdToken = (claims, { key = privateKey } = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ iss: ISSUER, sub: `subject-${claims.id}`, iat: now, exp: now + 3600, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: KEY_ID }).sign(key);
};
export const strangersKey = stranger.privateKey;

export function fakeTelegram({ clientId, clientSecret }) {
  const codes = new Map();
  const telegram = {
    tokenRequests: [],
    // null, or a replacement for the next answers of the token endpoint
    answer: null,
    // The customer confirms in Telegram -> the address the browser returns to
    confirm(authorizeUrl, claims, options) {
      const asked = new URL(authorizeUrl).searchParams;
      const code = randomUUID();
      codes.set(code, { asked, claims, options });
      return `${asked.get('redirect_uri')}?${new URLSearchParams({ code, state: asked.get('state') })}`;
    },
    async fetch(input, init = {}) {
      const url = String(input);
      if (url === `${ISSUER}/.well-known/jwks.json`) {
        return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KEY_ID, alg: 'RS256', use: 'sig' }] });
      }
      if (url !== `${ISSUER}/token` || init.method !== 'POST') throw new TypeError(`unexpected request to ${url}`);
      const sent = new URLSearchParams(init.body);
      telegram.tokenRequests.push({ sent, headers: new Headers(init.headers) });
      if (telegram.answer) return telegram.answer();
      const issued = codes.get(sent.get('code'));
      codes.delete(sent.get('code'));
      const challenge = createHash('sha256').update(sent.get('code_verifier') ?? '').digest('base64url');
      const basic = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
      if (!issued || new Headers(init.headers).get('authorization') !== basic || sent.get('grant_type') !== 'authorization_code'
        || sent.get('redirect_uri') !== issued.asked.get('redirect_uri') || challenge !== issued.asked.get('code_challenge')) {
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      return Response.json({
        access_token: 'unused', token_type: 'Bearer', expires_in: 3600,
        id_token: await signIdToken({ aud: clientId, ...issued.claims }, issued.options)
      });
    }
  };
  return telegram;
}
