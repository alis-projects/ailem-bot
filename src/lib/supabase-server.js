import { createClient } from '@supabase/supabase-js';

// Server-side Supabase client — uses service role key to bypass RLS
// Only use in server components, API routes, and server actions
//
// noStore: bypass the Next.js fetch (data) cache for every request of this
// client — for routes whose answers must always be current (support chat,
// admin checks). Default unchanged.
export function createServerSupabaseClient({ noStore = false } = {}) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error('Missing Supabase server environment variables');
  }

  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    ...(noStore ? { global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) } } : {}),
  });
}
