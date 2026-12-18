// @vitest-environment node
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, expect, test, vi } from 'vitest';
import { getSessionUser, signGoogleBearerSession, verifySession } from '../lib/customerSession';
import { verifyGoogleAppIdentity } from '../lib/googleAppIdentity';

const clientId = 'test.apps.googleusercontent.com';
const subject = '123456789012345678901';
let signer;
let publicKeys;

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  signer = privateKey;
  publicKeys = createLocalJWKSet({ keys: [{ ...await exportJWK(publicKey), kid: 'test-key' }] });
});

function token({ audience = clientId, issuer = 'https://accounts.google.com', expires = '5m', picture } = {}) {
  return new SignJWT({ name: 'Sinov', picture })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(signer);
}

test('identifies a Google account by subject after verifying the ID token', async () => {
  const proof = await token({ picture: 'https://lh3.googleusercontent.com/photo' });
  const identity = await verifyGoogleAppIdentity(proof, clientId, publicKeys);
  expect(identity).toEqual({
    subject,
    name: 'Sinov',
    picture: 'https://lh3.googleusercontent.com/photo',
    proofHash: expect.stringMatching(/^[a-f0-9]{64}$/)
  });
  expect(await verifyGoogleAppIdentity(proof, 'other.apps.googleusercontent.com', publicKeys)).toBeNull();
  expect(await verifyGoogleAppIdentity(await token({ issuer: 'https://other.invalid' }), clientId, publicKeys)).toBeNull();
  expect(await verifyGoogleAppIdentity(await token({ expires: '1s ago' }), clientId, publicKeys)).toBeNull();
});

test('a Google session requires an active mobile session with the matching subject', async () => {
  const uid = '00000000-0000-4000-8000-0000000000a1';
  const sid = '00000000-0000-4000-8000-0000000000b1';
  const secret = 's'.repeat(40);
  vi.stubEnv('CUSTOMER_SESSION_SECRET', secret);
  try {
    const session = signGoogleBearerSession({ uid, sid, sub: subject }, secret);
    const request = new Request('https://ailem.test', { headers: { authorization: `Bearer ${session}` } });
    const customer = { id: uid, google_subject: subject, telegram_id: null };
    const rpc = vi.fn().mockResolvedValueOnce({ data: customer }).mockResolvedValueOnce({
      data: { ...customer, google_subject: 'different-account' }
    }).mockResolvedValueOnce({ data: null });

    expect(verifySession(session, secret)).toBeNull();
    expect(await getSessionUser(request, { rpc })).toEqual(customer);
    expect(rpc).toHaveBeenCalledWith('read_customer_mobile_session', { p_id: sid, p_user_id: uid });
    expect(await getSessionUser(request, { rpc })).toBeNull();
    expect(await getSessionUser(request, { rpc })).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});
