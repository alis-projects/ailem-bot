import { checkAdmin } from '../adminAuth';
import { getSessionUser } from '../customerSession';
import { createServerSupabaseClient as getAdminDb } from '../supabase-server';
import { jsonError } from './response';

export { getAdminDb };

export function withAdmin(handler, {
  noStore = true,
  onDenied = (status) => jsonError(status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : 'SERVER_ERROR', status),
} = {}) {
  return async (request, context) => {
    const supabase = getAdminDb({ noStore });
    const admin = await checkAdmin(request, supabase);
    if (admin.status) return onDenied(admin.status);
    return handler(request, { ...context, supabase, admin });
  };
}

export function withCustomer(handler, {
  noStore = false,
  onMissing = () => jsonError('SESSION_REQUIRED', 401),
} = {}) {
  return async (request, context) => {
    const supabase = getAdminDb({ noStore });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return onMissing();
    return handler(request, { ...context, supabase, customer });
  };
}
