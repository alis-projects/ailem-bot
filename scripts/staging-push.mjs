import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { importPKCS8, SignJWT } from 'jose';
import { pushMessage, pushPreferenceFields, stagingPushEnabled } from '../src/lib/stagingPush.mjs';

const env = process.env;
if (!stagingPushEnabled()) throw new Error('Staging push requires an explicitly configured local staging database.');

const project = env.AILEM_STAGING_FIREBASE_PROJECT;
const runOnce = process.argv.includes('--once');
const useInteractiveToken = process.argv.includes('--access-token-stdin');
if (useInteractiveToken && !runOnce) throw new Error('An interactive token is only valid for a single test batch.');
if (!project || !env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Missing the staging Firebase project or local staging database configuration.');
}

const interactiveToken = useInteractiveToken ? (await readFile('/dev/stdin', 'utf8')).trim() : null;
if (useInteractiveToken && !interactiveToken) throw new Error('No interactive OAuth access token was supplied.');
const credentials = useInteractiveToken ? null :
  JSON.parse(await readFile(env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
if (credentials && credentials.project_id !== project) {
  throw new Error('The service account must belong to the staging Firebase project.');
}

const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});
const signingKey = credentials ? await importPKCS8(credentials.private_key, 'RS256') : null;
const tokenUrl = 'https://oauth2.googleapis.com/token';
let googleToken = null;

async function accessToken() {
  if (interactiveToken) return interactiveToken;
  if (googleToken && Date.now() < googleToken.expires) return googleToken.value;
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256', kid: credentials.private_key_id })
    .setIssuer(credentials.client_email)
    .setAudience(tokenUrl)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(signingKey);
  const response = await fetch(tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    }),
    signal: AbortSignal.timeout(8_000)
  });
  if (!response.ok) throw new Error('Staging Firebase authorization failed.');
  const json = await response.json();
  googleToken = { value: json.access_token, expires: Date.now() + (json.expires_in - 60) * 1000 };
  return googleToken.value;
}

async function complete(job) {
  const { error } = await supabase.from('customer_push_deliveries')
    .update({ finished_at: new Date().toISOString() })
    .eq('device_id', job.device_id).eq('notice_id', job.notice_id).eq('claim', job.claim);
  if (error) throw error;
}

async function deliver(job, bearer) {
  const [device, claim] = await Promise.all([
    supabase.from('customer_push_devices').select('user_id,mobile_session_id')
      .eq('id', job.device_id).eq('fid', job.fid)
      .not(pushPreferenceFields[job.kind], 'is', null).maybeSingle(),
    supabase.from('customer_push_deliveries').select('claim')
      .eq('device_id', job.device_id).eq('notice_id', job.notice_id)
      .eq('claim', job.claim).is('finished_at', null).maybeSingle()
  ]);
  if (device.error || claim.error) throw device.error || claim.error;
  if (!claim.data || !device.data) return complete(job);

  const { data: session, error: sessionError } = await supabase.from('customer_mobile_sessions')
    .select('expires_at').eq('id', device.data.mobile_session_id)
    .eq('user_id', device.data.user_id).is('revoked_at', null).maybeSingle();
  if (sessionError) throw sessionError;
  const now = Date.now();
  const ttl = Math.floor((Date.parse(session?.expires_at) - now) / 1000);
  if (!(ttl > 0)) return complete(job);

  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(project)}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: pushMessage(job, ttl, now) }),
    signal: AbortSignal.timeout(7_000)
  });
  if (response.ok) return complete(job);

  const result = await response.json().catch(() => ({}));
  if (result.error?.details?.some(detail => detail.errorCode === 'UNREGISTERED')) {
    const { error: removeError } = await supabase.from('customer_push_devices').delete()
      .eq('id', job.device_id).eq('fid', job.fid).eq('mobile_session_id', device.data.mobile_session_id);
    if (removeError) throw removeError;
    return;
  }
  if (response.status === 401) googleToken = null;
  throw new Error(`FCM rejected a staging alert (HTTP ${response.status}).`);
}

async function run() {
  const bearer = await accessToken();
  const { data, error } = await supabase.rpc('claim_customer_push_deliveries');
  if (error) throw error;
  const jobs = data || [];
  const results = await Promise.allSettled(jobs.map(job => deliver(job, bearer)));
  const failed = results.filter(result => result.status === 'rejected').length;
  if (jobs.length) console.info('Staging push batch', { accepted: jobs.length - failed, failed });
  if (failed) throw new Error('One or more deliveries failed. Pending alerts will retry after their lease expires.');
}

do {
  try {
    await run();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Staging push database request failed.');
    if (runOnce) process.exitCode = 1;
  }
  if (!runOnce) await delay(15_000);
} while (!runOnce);
