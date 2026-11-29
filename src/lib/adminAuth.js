// Server-only: is the caller an Ailem admin?
//
// The admin panel signs in with Supabase Auth; admin rights are a row in
// public.admin_users (the same rule as public.is_admin()). Routes pass the
// browser's access token as `Authorization: Bearer <token>`.
//
// Returns { userId, email } for an admin, otherwise { status } (401 / 403 / 500).
export async function checkAdmin(request, supabaseAdmin) {
  const header = request.headers.get('authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return { status: 401 };

  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(match[1]);
  if (userError || !userData?.user) return { status: 401 };

  const { data: adminRow, error: adminError } = await supabaseAdmin
    .from('admin_users')
    .select('user_id')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (adminError) return { status: 500 };
  if (!adminRow) return { status: 403 };

  return { userId: userData.user.id, email: userData.user.email || null };
}
