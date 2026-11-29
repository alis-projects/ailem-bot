import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { getSessionUser } from '../../../../src/lib/customerSession';
import {
  SUPPORT_COOKIE, newSupportToken, readSupportToken, sessionIdFromToken, supportCookieOptions
} from '../../../../src/lib/supportSession';

// POST /api/support/message — a site visitor writes to support.
//
// The server decides everything except the text: the dialog comes from the
// httpOnly support cookie (created on the first message), the sender is
// always 'user', and the name shown to the admin in Telegram comes from the
// signed-in customer session (or "Mehmon"). session_id / user_id / user_name
// sent by the browser are ignored.
export const dynamic = 'force-dynamic';

const MAX_MESSAGE_LENGTH = 2000;

export async function POST(request) {
  const { success: withinLimit } = rateLimit(request, { maxRequests: 15, windowMs: 60_000 });
  if (!withinLimit) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!message) {
    return NextResponse.json({ error: 'Message is required' }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json({ error: `Message too long (max ${MAX_MESSAGE_LENGTH} chars)` }, { status: 400 });
  }

  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    let token = readSupportToken(request);
    const isNew = !token;
    if (isNew) token = newSupportToken();
    const sessionId = sessionIdFromToken(token);

    const { data, error } = await supabase
      .from('support_messages')
      .insert({ session_id: sessionId, sender: 'user', message })
      .select('id, created_at')
      .single();
    if (error) throw error;

    // Forward to the admin in Telegram. The message is already saved: a
    // Telegram failure is reported, not turned into an error for the visitor.
    let forwarded = false;
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const adminChatId = process.env.NEXT_PUBLIC_ADMIN_CHAT_ID;
    if (botToken && adminChatId) {
      let who = 'Mehmon';
      try {
        const customer = await getSessionUser(request, supabase);
        if (customer) who = `${String(customer.name || 'Mijoz').slice(0, 100)} (ID: ${customer.id})`;
      } catch {
        // unknown visitor
      }
      const text = `💬 Sayt orqali xabar\n👤 ${who}\n🔑 Session: ${sessionId}\n\n${message}`;
      try {
        const tg = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: adminChatId, text }),
        });
        forwarded = tg.ok;
      } catch (e) {
        console.error('Support message: Telegram forward failed', e?.message);
      }
    }

    const res = NextResponse.json({ id: data.id, created_at: data.created_at, forwarded });
    if (isNew) res.cookies.set(SUPPORT_COOKIE, token, supportCookieOptions(request));
    return res;
  } catch (err) {
    console.error('Support message error:', err?.message);
    return NextResponse.json({ error: 'Failed to send message' }, { status: 500 });
  }
}
