// Opens Telegram for sign-in (src/lib/telegramWebLogin.js).
//   GET /api/auth/telegram/start?returnTo=<page>  ->  303 to Telegram
import { rateLimit } from '../../../../../src/lib/rate-limit';
import { backToLogin, getTelegramWebLogin, redirectTo, startAttempt, startOnSite } from '../../../../../src/lib/telegramWebLogin';
import { loginReturnPage } from '../../../../../src/utils/navigation';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const returnTo = loginReturnPage(new URL(request.url).searchParams.get('returnTo'));
  const elsewhere = startOnSite(request, returnTo);
  if (elsewhere) return redirectTo(elsewhere);
  // By address, which customers of one mobile operator can share
  const { success } = rateLimit(request, { bucket: 'telegram-start', maxRequests: 60, windowMs: 60_000 });
  if (!success) return backToLogin('busy', returnTo);

  const config = getTelegramWebLogin();
  if (!config) return backToLogin('unavailable', returnTo);
  return startAttempt(request, config, returnTo);
}
