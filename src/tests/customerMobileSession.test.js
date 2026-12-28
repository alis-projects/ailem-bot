// @vitest-environment node
import { createHash, generateKeyPairSync, randomInt, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { POST as mobileLogin } from '../../app/api/auth/telegram-app-login/route';
import { GET as webCallback } from '../../app/api/auth/telegram/callback/route';
import { GET as webStart } from '../../app/api/auth/telegram/start/route';
import { POST as logout } from '../../app/api/auth/logout/route';
import { GET as getProfile } from '../../app/api/me/route';
import { MOBILE_SESSION_TTL_SECONDS, signBearerSession, signSession, verifyBearerSession, verifySession } from '../lib/customerSession';
import { verifyTelegramAppIdentity } from '../lib/telegramAppIdentity';

const CLIENT_ID = '12345';
const SECRET = 'synthetic-customer-session-secret-for-tests';
const ISSUER = 'https://oauth.telegram.org';
const KEY_ID = 'test-telegram-key';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const telegramId = randomInt(8_000_000_000_000, 8_001_000_000_000);
const makeAssertion = (claims = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: ISSUER, aud: CLIENT_ID, sub: 'oidc-subject', id: telegramId, name: 'Flutter QA',
    iat: now, exp: now + 1800, ...claims
  }).setProtectedHeader({ alg: 'RS256', kid: KEY_ID }).sign(privateKey);
};

let requestNumber = 0;
function request({ method = 'GET', token, cookie, body } = {}) {
  const headers = { host: '127.0.0.1', 'x-forwarded-for': `10.79.0.${++requestNumber}` };
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  if (body) headers['Content-Type'] = 'application/json';
  return new Request('http://127.0.0.1/', { method, headers, body: body && JSON.stringify(body) });
}

beforeAll(() => {
  const actualFetch = globalThis.fetch;
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KEY_ID, alg: 'RS256', use: 'sig' };
  vi.stubGlobal('fetch', (input, init) => {
    if (String(input) === `${ISSUER}/.well-known/jwks.json`) {
      return Promise.resolve(Response.json({ keys: [jwk] }));
    }
    if (String(input) === `${ISSUER}/token`) return makeAssertion().then(id_token => Response.json({ id_token }));
    return actualFetch(input, init);
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('Telegram uses the verified account id and rejects invalid claims and signatures', async () => {
  const valid = await makeAssertion();
  expect(await verifyTelegramAppIdentity(valid, CLIENT_ID)).toMatchObject({
    profile: { id: String(telegramId), first_name: 'Flutter QA' },
    proofHash: createHash('sha256').update(valid.split('.').slice(0, 2).join('.')).digest('hex')
  });

  const now = Math.floor(Date.now() / 1000);
  const invalidClaims = [
    { aud: '12346' }, { aud: [CLIENT_ID, '12346'] }, { iss: 'https://example.test' },
    { exp: now - 6 }, { iat: now - 306 }, { iat: now + 60 }, { id: undefined }, { id: 'someone-else' }
  ];
  for (const claims of invalidClaims) {
    expect(await verifyTelegramAppIdentity(await makeAssertion(claims), CLIENT_ID)).toBeNull();
  }
  // a server clock a few seconds behind Telegram's
  expect(await verifyTelegramAppIdentity(await makeAssertion({ iat: now + 3 }), CLIENT_ID)).not.toBeNull();
  const [header, payload, signature] = valid.split('.');
  const changedSignature = (signature.startsWith('A') ? 'B' : 'A') + signature.slice(1);
  expect(await verifyTelegramAppIdentity(`${header}.${payload}.${changedSignature}`, CLIENT_ID)).toBeNull();
});

test('website cookies and mobile Bearer credentials are distinct and expire independently', () => {
  const claims = { uid: randomUUID(), tid: '100', sid: randomUUID() };
  const now = Date.now();
  const mobile = signBearerSession(claims, SECRET, now);
  const web = signSession(claims, SECRET, now);
  expect(verifyBearerSession(request({ token: mobile }), SECRET, now)).toEqual(claims);
  expect(verifyBearerSession(request({ token: mobile }), SECRET, now + MOBILE_SESSION_TTL_SECONDS * 1000)).toBeNull();
  expect(verifyBearerSession(request({ token: web }), SECRET, now)).toBeNull();
  expect(verifySession(mobile, SECRET, now)).toBeNull();
  expect(verifySession(web, SECRET, now)).toEqual({ uid: claims.uid, tid: claims.tid });
});

const localUrl = process.env.LOCAL_DB_URL;
const localServiceKey = process.env.LOCAL_DB_SERVICE_ROLE_KEY;
const localEnabled = Boolean(localUrl && localServiceKey);
if (localEnabled && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(localUrl)) {
  throw new Error('Refusing mobile session tests against a non-local Supabase instance');
}

describe.skipIf(!localEnabled)('mobile login with local Supabase', () => {
  let service;
  const login = (idToken) => mobileLogin(request({ method: 'POST', body: { idToken } }));
  const signOut = (token) => logout(request({ method: 'POST', token }));

  beforeAll(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', localUrl);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', localServiceKey);
    vi.stubEnv('TELEGRAM_OIDC_CLIENT_ID', CLIENT_ID);
    vi.stubEnv('CUSTOMER_SESSION_SECRET', SECRET);
    vi.stubEnv('TELEGRAM_OIDC_CLIENT_SECRET', 'synthetic-client-secret');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://127.0.0.1');
    service = createClient(localUrl, localServiceKey, { auth: { persistSession: false } });
  });

  afterAll(async () => {
    const { data, error } = await service.from('users').select('id').eq('telegram_id', telegramId).maybeSingle();
    expect(error).toBeNull();
    if (!data) return;
    expect((await service.from('customer_mobile_sessions').delete().eq('user_id', data.id)).error).toBeNull();
    expect((await service.from('users').delete().eq('id', data.id)).error).toBeNull();
  });

  test('one exchange wins, uses the same account as the website, and logout revokes only that session', async () => {
    const contact = { phone_number: '998901234567', phone_number_verified: true };
    const idToken = await makeAssertion(contact);
    const attempts = await Promise.all([login(idToken), login(idToken)]);
    expect(attempts.map(response => response.status).sort()).toEqual([200, 401]);
    const loggedIn = attempts.find(response => response.status === 200);
    expect(loggedIn.headers.get('set-cookie')).toBeNull();
    expect(loggedIn.headers.get('cache-control')).toBe('no-store');
    const mobile = await loggedIn.json();
    expect(mobile).toMatchObject({ token_type: 'Bearer', expires_in: 86400, user: { telegramId, phone: '+998901234567' } });
    const token = mobile.access_token;

    const asked = await webStart(request());
    const state = new URL(asked.headers.get('location')).searchParams.get('state');
    const web = await webCallback(new Request(`http://127.0.0.1/?code=synthetic&state=${state}`, {
      headers: { cookie: asked.headers.getSetCookie()[0].split(';')[0] }
    }));
    expect(web.headers.get('location')).toBe('/');
    const cookie = web.headers.getSetCookie().find(c => c.startsWith('ailem_session=')).split(';')[0];
    expect((await (await getProfile(request({ cookie }))).json()).user.id).toBe(mobile.user.id);

    const second = await login(await makeAssertion({ ...contact, jti: randomUUID() }));
    expect(second.status).toBe(200);
    const secondToken = (await second.json()).access_token;
    const profile = await getProfile(request({ token }));
    expect(profile.status).toBe(200);
    expect((await profile.json()).user.id).toBe(mobile.user.id);
    expect((await getProfile(request({ cookie: `ailem_session=${token}` }))).status).toBe(401);

    expect((await signOut(token)).status).toBe(200);
    expect((await signOut(token)).status).toBe(200);
    expect((await getProfile(request({ token }))).status).toBe(401);
    expect((await getProfile(request({ token, cookie }))).status).toBe(401);
    expect((await getProfile(request({ token: secondToken }))).status).toBe(200);
    expect((await getProfile(request({ cookie }))).status).toBe(200);
    expect((await login(idToken)).status).toBe(401);
  });
});

test('the mobile identity accepts a signed verified phone, never an unverified one', async () => {
  const claims = { phone_number: '998901234567', phone_number_verified: true };
  const identity = async extra => (await verifyTelegramAppIdentity(await makeAssertion({ ...claims, ...extra }), CLIENT_ID)).verifiedPhone;
  expect(await identity({})).toBe('+998901234567');
  expect(await identity({ phone_number_verified: undefined })).toBeFalsy();
});
