import { localStagingEnabled } from '../../../src/lib/stagingDatabase';

export function stagingSupportTelegram(env = process.env) {
  if (!localStagingEnabled('AILEM_STAGING_INBOX', env)) return null;
  return {
    botToken: env.AILEM_STAGING_SUPPORT_BOT_TOKEN,
    adminChatId: env.AILEM_STAGING_SUPPORT_ADMIN_CHAT_ID,
    webhookSecret: env.AILEM_STAGING_SUPPORT_WEBHOOK_SECRET,
  };
}

/** Returns the Telegram message ID (0 if Telegram omitted it), or null on failure. */
export async function forwardSupportMessage({ botToken, adminChatId, source, customer, sessionId, message }) {
  if (!botToken || !adminChatId) return null;
  const who = customer
    ? `${String(customer.name || 'Mijoz').replace(/\s+/g, ' ').slice(0, 100)} (ID: ${customer.id})`
    : 'Mehmon';
  const text = `💬 ${source} orqali xabar\n🔑 Session: ${sessionId}\n👤 ${who}\n\n${message}`;
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: adminChatId, text }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      console.error('Support message: Telegram forward failed', response.status);
      return null;
    }
    // The Telegram message ID marks a user message as delivered to the admin.
    const body = await response.json().catch(() => null);
    const messageId = Number(body?.result?.message_id);
    return Number.isSafeInteger(messageId) && messageId > 0 ? messageId : 0;
  } catch (error) {
    console.error('Support message: Telegram forward failed', error?.name);
    return null;
  }
}
