// Telegram sends the browser back here (src/lib/telegramWebLogin.js).
//   GET /api/auth/telegram/callback?code&state  ->  303 to the page the
//   customer came from, or to /login?error=...
// A sign-in that does not finish leaves the current session as it is.
import { randomUUID } from 'node:crypto';
import { SESSION_COOKIE, sessionCookieOptions, signSession } from '../../../../../src/lib/customerSession';
import { rateLimit } from '../../../../../src/lib/rate-limit';
import { createServerSupabaseClient } from '../../../../../src/lib/supabase-server';
import { verifyTelegramAppIdentity } from '../../../../../src/lib/telegramAppIdentity';
import { saveTelegramCustomer } from '../../../../../src/lib/telegramCustomer';
import { backToLogin, endAttempt, exchangeCode, getTelegramWebLogin, readAttempt, redirectTo } from '../../../../../src/lib/telegramWebLogin';
import { getHref } from '../../../../../src/utils/navigation';
import { SIGNED_IN_COOKIE } from '../../../../../src/utils/signedInMarker';

export const dynamic = 'force-dynamic';

const MAX_CODE_LENGTH = 4096;

// To stdout, since console.* is removed from production builds. Reasons only:
// no code, token, account or address.
const report = (reason) => process.stdout.write(`${JSON.stringify({ event: 'telegram_login_failed', reason })}\n`);

async function findCustomer(config, query, attempt) {
  if (query.get('error')) return { error: query.get('error') === 'access_denied' ? 'cancelled' : 'failed' };
  const code = query.get('code');
  if (!code || code.length > MAX_CODE_LENGTH) return { error: 'failed' };

  const { idToken, ...refused } = await exchangeCode(config, code, attempt.verifier);
  if (!idToken) return refused;
  try {
    const identity = await verifyTelegramAppIdentity(idToken, config.clientId);
    if (!identity) return { error: 'failed', reason: 'id_token_refused' };
    const customer = await saveTelegramCustomer(createServerSupabaseClient({ noStore: true }), identity.profile);
    return customer ? { customer } : { error: 'unavailable', reason: 'account_not_saved' };
  } catch {
    return { error: 'unavailable', reason: 'keys_or_database' };
  }
}

export async function GET(request) {
  const { success } = rateLimit(request, { bucket: 'telegram-callback', maxRequests: 60, windowMs: 60_000 });
  if (!success) return backToLogin('busy');
  const config = getTelegramWebLogin();
  if (!config) return backToLogin('unavailable');

  const query = new URL(request.url).searchParams;
  const attempt = readAttempt(request, config, query.get('state'));
  // Not an answer to this browser: an attempt of its own may still be open
  if (!attempt) return backToLogin('expired');

  const { customer, error, reason } = await findCustomer(config, query, attempt);
  if (reason) report(reason);
  if (!customer) return endAttempt(request, backToLogin(error, attempt.returnTo));

  const response = redirectTo(getHref(attempt.returnTo));
  const options = sessionCookieOptions(request);
  response.cookies.set(SESSION_COOKIE, signSession({ uid: customer.id, tid: customer.telegram_id }, config.sessionSecret), options);
  response.cookies.set(SIGNED_IN_COOKIE, randomUUID(), { ...options, httpOnly: false });
  return endAttempt(request, response);
}
