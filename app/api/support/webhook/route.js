import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { stagingSupportTelegram } from '../supportTelegram';

export const dynamic = 'force-dynamic';

// Verify Telegram's webhook secret (setWebhook secret_token). Fails closed:
// without TELEGRAM_WEBHOOK_SECRET nothing is accepted.
function verifyTelegramSecret(request, secretToken) {
  if (!secretToken) return false;
  const headerToken = request.headers.get('x-telegram-bot-api-secret-token') || '';
  const a = Buffer.from(headerToken);
  const b = Buffer.from(secretToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request) {
  try {
    const telegram = stagingSupportTelegram() ?? {
      webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET,
      adminChatId: process.env.NEXT_PUBLIC_ADMIN_CHAT_ID,
    };
    // Verify webhook authenticity
    if (!verifyTelegramSecret(request, telegram.webhookSecret)) {
      return NextResponse.json({ ok: false }, { status: 403 });
    }

    const update = await request.json();
    const msg = update?.message;
    if (!msg || !msg.text) {
      return NextResponse.json({ ok: true });
    }

    const fromId = String(msg.from?.id || msg.chat?.id);

    // Only process messages from admin
    if (!telegram.adminChatId || fromId !== String(telegram.adminChatId)) {
      return NextResponse.json({ ok: true });
    }

    const msgText = msg.text;

    // Try reply_to_message first (admin replied to forwarded message)
    let sessionId = null;
    if (msg.reply_to_message?.text) {
      const match = msg.reply_to_message.text.match(/Session: ([\w-]+)/);
      if (match) {
        // Validate UUID format
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (uuidRegex.test(match[1])) {
          sessionId = match[1];
        }
      }
    }

    // Fallback: message starts with session ID on first line
    // Format: "<session-id>\nreply text"
    if (!sessionId) {
      const lines = msgText.split('\n');
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (lines.length >= 2 && uuidRegex.test(lines[0].trim())) {
        sessionId = lines[0].trim();
      }
    }

    if (!sessionId) {
      return NextResponse.json({ ok: true });
    }

    const replyText = msg.reply_to_message ? msgText : msgText.split('\n').slice(1).join('\n').trim();
    if (!replyText) {
      return NextResponse.json({ ok: true });
    }
    const supabase = createServerSupabaseClient({ noStore: true });

    // Only into a dialog a visitor actually started
    const { count, error: findError } = await supabase
      .from('support_messages')
      .select('id', { count: 'exact', head: true })
      .eq('session_id', sessionId)
      .eq('sender', 'user');
    if (findError || !count) {
      if (findError) console.error('Support webhook: dialog lookup failed', findError.message);
      return NextResponse.json({ ok: true });
    }

    const { error: insertError } = await supabase.from('support_messages').insert({
      session_id: sessionId,
      sender: 'admin',
      message: replyText,
      telegram_message_id: msg.message_id,
    });
    if (insertError) {
      console.error('Failed to save admin reply:', insertError.message);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Support webhook error:', err?.message);
    // Always return 200 to Telegram
    return NextResponse.json({ ok: true });
  }
}
