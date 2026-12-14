import { inboxBody, inboxEndpoint, inboxJson } from '../../../../src/lib/customerInbox';
import { UUID_RE } from '../../../../src/lib/http/request';

export const dynamic = 'force-dynamic';
const MESSAGE_FIELDS = 'id,sender,message,created_at';

async function getThread(supabase, userId) {
  const { data, error } = await supabase.from('customer_support_threads')
    .select('session_id').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data?.session_id ?? null;
}

export const GET = inboxEndpoint('customer-support-read', async (_request, { supabase, customer }) => {
  const thread = await getThread(supabase, customer.id);
  if (!thread) return inboxJson({ messages: [] });
  const { data, error } = await supabase.from('support_messages').select(MESSAGE_FIELDS)
    .eq('session_id', thread).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(100);
  if (error) throw error;
  return inboxJson({ messages: (data || []).reverse() });
});

export const POST = inboxEndpoint('customer-support-send', async (request, { supabase, customer }) => {
  const body = await inboxBody(request);
  const id = body?.id;
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (typeof id !== 'string' || !UUID_RE.test(id) || !message || message.length > 2000) {
    return inboxJson({ error: 'BAD_REQUEST' }, 400);
  }

  // The account owns its thread. Existing web support cookies do not grant access to it.
  const { error: threadError } = await supabase.from('customer_support_threads')
    .upsert({ user_id: customer.id }, { onConflict: 'user_id', ignoreDuplicates: true });
  if (threadError) throw threadError;
  const thread = await getThread(supabase, customer.id);
  if (!thread) throw new Error('Support thread unavailable');

  const { data: rows, error } = await supabase.from('support_messages')
    .upsert({ id, session_id: thread, sender: 'user', message }, { onConflict: 'id', ignoreDuplicates: true })
    .select(MESSAGE_FIELDS);
  if (error) throw error;
  if (rows?.[0]) return inboxJson({ message: rows[0] }, 201);

  const { data, error: lookupError } = await supabase.from('support_messages').select(MESSAGE_FIELDS)
    .eq('session_id', thread).eq('sender', 'user').eq('id', id).maybeSingle();
  if (lookupError) throw lookupError;
  if (data?.message !== message) return inboxJson({ error: 'MESSAGE_CONFLICT' }, 409);
  return inboxJson({ message: data });
}, { limit: 15 });
