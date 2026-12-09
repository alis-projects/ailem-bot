import { NextResponse } from 'next/server';
import { withAdmin } from '../../../../src/lib/http/auth';
import { jsonError } from '../../../../src/lib/http/response';

export const dynamic = 'force-dynamic';

// GET /api/support/sessions — list all unique sessions with last message preview
// Admin only (Supabase session + admin_users).
const loadSessions = withAdmin(async (_request, { supabase }) => {
  // every message, in pages of 1000 (PostgREST max-rows: a single select
  // silently dropped older conversations once there were more messages)
  const PAGE = 1000;
  const data = [];
  for (let from = 0; ; from += PAGE) {
    const { data: page, error } = await supabase
      .from('support_messages')
      .select('session_id, sender, message, created_at')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    data.push(...(page || []));
    if (!page || page.length < PAGE || from > 200 * PAGE) break;
  }

  // Group by session_id (newest first): the latest message per session, and
  // as unread the user messages after the admin's last reply
  const sessionsMap = new Map();
  const answered = new Set();
  for (const msg of data) {
    if (!sessionsMap.has(msg.session_id)) {
      sessionsMap.set(msg.session_id, {
        session_id: msg.session_id,
        last_message: msg.message,
        last_sender: msg.sender,
        last_at: msg.created_at,
        unread: 0,
      });
    }
    if (msg.sender === 'admin') answered.add(msg.session_id);
    else if (msg.sender === 'user' && !answered.has(msg.session_id)) sessionsMap.get(msg.session_id).unread += 1;
  }
  const sessions = Array.from(sessionsMap.values());

  // Sort by last message time descending
  sessions.sort((a, b) => new Date(b.last_at) - new Date(a.last_at));

  return NextResponse.json({ sessions });
}, { onDenied: (status) => jsonError('Forbidden', status) });

export async function GET(request) {
  try {
    return await loadSessions(request);
  } catch (err) {
    console.error('Support sessions fetch error:', err?.message);
    return NextResponse.json({ error: 'Failed to fetch sessions' }, { status: 500 });
  }
}
