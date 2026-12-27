// A customer's session cookie for tests against the running local app, signed
// with its CUSTOMER_SESSION_SECRET (LOCAL_SESSION_SECRET). Sign-in itself is
// checked by telegramWebLogin.test.js and telegramWebLogin.localdb.test.js.
import { SESSION_COOKIE, signSession } from '../../lib/customerSession';

export async function sessionCookie(service, telegramId, secret) {
  const { data, error } = await service.from('users').select('id, telegram_id').eq('telegram_id', String(telegramId)).single();
  if (error) throw error;
  return `${SESSION_COOKIE}=${signSession({ uid: data.id, tid: data.telegram_id }, secret)}`;
}
