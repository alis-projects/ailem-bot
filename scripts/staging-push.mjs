import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { importPKCS8, SignJWT } from 'jose';
import { pushMessage, pushPreferenceFields, stagingPushEnabled } from '../src/lib/stagingPush.mjs';

const env = process.env;
if (!stagingPushEnabled()) throw new Error('Staging push requires an explicitly configured local staging database.');

const project = env.AILEM_STAGING_FIREBASE_PROJECT;
const credentials = JSON.parse(await readFile(env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
if (!project || credentials.project_id !== project || !env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Missing credentials for the staging Firebase project or local staging database.');
}

const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});
const signingKey = await importPKCS8(credentials.private_key, 'RS256');
const tokenUrl = 'https://oauth2.googleapis.com/token';
let googleToken = null;

async function accessToken() {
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
  const { data, error } = await supabase.from('customer_push_devices').select('id')
    .eq('id', job.device_id).eq('fid', job.fid)
    .not(pushPreferenceFields[job.kind], 'is', null).maybeSingle();
  if (error) throw error;
  if (!data) return complete(job);

  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(project)}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: pushMessage(job) }),
    signal: AbortSignal.timeout(7_000)
  });
  if (response.ok) return complete(job);

  const result = await response.json().catch(() => ({}));
  if (result.error?.details?.some(detail => detail.errorCode === 'UNREGISTERED')) {
    const { error: removeError } = await supabase.from('customer_push_devices').delete()
      .eq('id', job.device_id).eq('fid', job.fid);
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
    if (process.argv.includes('--once')) process.exitCode = 1;
  }
  if (!process.argv.includes('--once')) await delay(15_000);
} while (!process.argv.includes('--once'));
