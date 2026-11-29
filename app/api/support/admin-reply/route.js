import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { checkAdmin } from '../../../../src/lib/adminAuth';
import { UUID_RE } from '../../../../src/lib/supportSession';

// POST /api/support/admin-reply — an admin answers from the web panel.
// Admin only (Supabase session + admin_users). The reply goes only into an
// existing dialog; the sender 'admin' is set here, never by the browser.
export const dynamic = 'force-dynamic';

const MAX_MESSAGE_LENGTH = 4000;

export async function POST(request) {
  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const admin = await checkAdmin(request, supabase);
    if (admin.status) return NextResponse.json({ error: 'Forbidden' }, { status: admin.status });

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    const sessionId = typeof body?.session_id === 'string' ? body.session_id : '';
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!UUID_RE.test(sessionId) || !message) {
      return NextResponse.json({ error: 'session_id and message are required' }, { status: 400 });
    }
    if (message.length > MAX_MESSAGE_LENGTH) {
      return NextResponse.json({ error: 'Message too long' }, { status: 400 });
    }

    const { count, error: findError } = await supabase
      .from('support_messages')
      .select('id', { count: 'exact', head: true })
      .eq('session_id', sessionId)
      .eq('sender', 'user');
    if (findError) throw findError;
    if (!count) return NextResponse.json({ error: 'Unknown dialog' }, { status: 404 });

    const { data, error } = await supabase
      .from('support_messages')
      .insert({ session_id: sessionId, sender: 'admin', message })
      .select('id')
      .single();
    if (error) throw error;

    return NextResponse.json({ id: data.id });
  } catch (err) {
    console.error('Admin reply error:', err?.message);
    return NextResponse.json({ error: 'Failed to send reply' }, { status: 500 });
  }
}
