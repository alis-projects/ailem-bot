import { createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {
  timeoutDuration: 5000
});
const rejectedTokenCodes = new Set([
  'ERR_JWT_EXPIRED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_INVALID', 'ERR_JWS_INVALID',
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JOSE_NOT_SUPPORTED',
  'ERR_JWKS_NO_MATCHING_KEY'
]);

export function getGoogleAppClientId() {
  const id = process.env.AILEM_GOOGLE_OAUTH_CLIENT_ID;
  return process.env.AILEM_STAGING_GOOGLE_SIGN_IN === '1' &&
    /^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$/.test(id ?? '') ? id : null;
}

export async function verifyGoogleAppIdentity(token, clientId, keySet = keys) {
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keySet, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: clientId,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'iat', 'exp'],
      maxTokenAge: '5m'
    }));
  } catch (error) {
    if (rejectedTokenCodes.has(error?.code)) {
      console.info('Google app login rejected ID token:', error.code, error.claim ?? '', error.reason ?? '');
      return null;
    }
    throw error;
  }

  if (typeof payload.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(payload.sub)) return null;
  let picture = '';
  if (typeof payload.picture === 'string' && payload.picture.length <= 1000) {
    const url = URL.canParse(payload.picture) ? new URL(payload.picture) : null;
    if (url?.protocol === 'https:' && url.hostname.endsWith('.googleusercontent.com') && !url.username && !url.password) {
      picture = url.href;
    }
  }
  return {
    subject: payload.sub,
    name: typeof payload.name === 'string' ? payload.name.trim().slice(0, 200) : '',
    picture,
    proofHash: createHash('sha256').update(`google:${token.slice(0, token.lastIndexOf('.'))}`).digest('hex')
  };
}
