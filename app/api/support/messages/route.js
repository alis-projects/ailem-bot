import { NextResponse } from 'next/server';
import { UUID_RE } from '../../../../src/lib/http/request';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { checkAdmin } from '../../../../src/lib/adminAuth';
import { readSupportToken, sessionIdFromToken } from '../../../../src/lib/supportSession';

// GET /api/support/messages
//   visitor:  no query — the messages of the visitor's own dialog (support cookie)
//   admin:    ?session_id=<id> with Authorization: Bearer <admin token>
// A visitor can never pick another dialog: session_id without admin rights
// is refused.
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const requested = new URL(request.url).searchParams.get('session_id');

    let sessionId;
    if (requested) {
      const admin = await checkAdmin(request, supabase);
      if (admin.status) return NextResponse.json({ error: 'Forbidden' }, { status: admin.status });
      if (!UUID_RE.test(requested)) return NextResponse.json({ error: 'Invalid session_id' }, { status: 400 });
      sessionId = requested;
    } else {
      const token = readSupportToken(request);
      if (!token) return NextResponse.json({ messages: [] }, { headers: { 'Cache-Control': 'no-store' } });
      sessionId = sessionIdFromToken(token);
    }

    const { data, error } = await supabase
      .from('support_messages')
      .select('id, sender, message, created_at')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true });
    if (error) throw error;

    return NextResponse.json({ messages: data || [] }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('Support messages fetch error:', err?.message);
    return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500 });
  }
}
