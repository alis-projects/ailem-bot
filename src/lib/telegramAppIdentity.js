// Telegram ID tokens of the app (telegram-app-login) and the website
// (telegram/callback): one bot, one Client ID.
import { createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const ISSUER = 'https://oauth.telegram.org';
const keys = createRemoteJWKSet(new URL('/.well-known/jwks.json', ISSUER), { timeoutDuration: 5000 });
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const rejectedTokenCodes = new Set([
  'ERR_JWT_EXPIRED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_INVALID', 'ERR_JWS_INVALID',
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JOSE_NOT_SUPPORTED',
  'ERR_JWKS_NO_MATCHING_KEY'
]);

const text = value => typeof value === 'string' ? value : '';

export function getTelegramAppClientId() {
  const id = process.env.TELEGRAM_OIDC_CLIENT_ID;
  return typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id) ? id : null;
}

export async function verifyTelegramAppIdentity(token, clientId) {
  if (typeof token !== 'string' || token.length > 8192 || !TOKEN_PATTERN.test(token)) return null;
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keys, {
      issuer: ISSUER,
      audience: clientId,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'iat', 'exp', 'id'],
      maxTokenAge: '5m',
      // A server clock a little behind Telegram's must not refuse a fresh token
      clockTolerance: 5
    }));
  } catch (error) {
    if (rejectedTokenCodes.has(error?.code)) return null;
    throw error;
  }

  // The Telegram account id is the one the old website widget gave. The OIDC subject is not that id.
  const id = typeof payload.id === 'number' && Number.isSafeInteger(payload.id)
    ? String(payload.id)
    : text(payload.id);
  if (!/^[1-9]\d{0,19}$/.test(id) || typeof payload.sub !== 'string' || !payload.sub || payload.aud !== clientId) return null;

  // Hash the signed header and payload, excluding the signature's representation.
  const proofHash = createHash('sha256').update(token.slice(0, token.lastIndexOf('.'))).digest('hex');
  const digits = text(payload.phone_number).replace(/^\+/, '');
  const valid = digits.startsWith('998') ? /^998\d{9}$/.test(digits) : /^[1-9]\d{6,14}$/.test(digits);
  const verifiedPhone = payload.phone_number_verified === true && valid ? '+' + digits : null;
  const hasNameParts = text(payload.given_name) || text(payload.family_name);
  return {
    proofHash,
    verifiedPhone,
    profile: {
      id,
      first_name: hasNameParts ? text(payload.given_name) : text(payload.name),
      last_name: text(payload.family_name),
      username: text(payload.preferred_username),
      photo_url: text(payload.picture)
    }
  };
}
