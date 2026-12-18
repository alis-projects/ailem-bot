import { NextResponse } from 'next/server';
import { withCustomer } from '../../../../src/lib/http/auth';
import { jsonError } from '../../../../src/lib/http/response';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { REVIEW_PHOTO_BUCKET } from '../../../../src/lib/reviewPhotos';

const headers = { 'Cache-Control': 'no-store' };
const failure = (code, status) => jsonError(code, status, { headers });

const deleteAccount = withCustomer(async (_request, { supabase, customer }) => {
  const { data, error } = await supabase.rpc('delete_staging_customer_account', { p_user_id: customer.id });
  if (error) throw error;
  if (data?.result === 'active_orders') return failure('ACTIVE_ORDERS', 409);
  if (data?.result === 'bonus_debt') return failure('BONUS_DEBT', 409);
  if (data?.result === 'unavailable') return failure('ACCOUNT_DELETION_UNAVAILABLE', 403);
  if (!['deleted', 'not_found'].includes(data?.result)) throw new Error('Unexpected account deletion result');

  // The transaction removes access immediately. If Storage fails, the existing
  // orphan review-photo cleanup can remove the private files on its next run.
  const paths = data.photo_paths ?? [];
  for (let offset = 0; offset < paths.length; offset += 100) {
    try {
      const { error: storageError } = await supabase.storage.from(REVIEW_PHOTO_BUCKET)
        .remove(paths.slice(offset, offset + 100));
      if (storageError) throw storageError;
    } catch (storageError) {
      console.error('Account review photo cleanup failed:', storageError?.code || 'storage_error');
    }
  }
  return NextResponse.json({ deleted: true }, { headers });
}, { noStore: true, onMissing: () => failure('SESSION_REQUIRED', 401) });

export async function DELETE(request) {
  if (process.env.AILEM_STAGING_ACCOUNT_SETTINGS !== '1' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:55721') {
    return failure('NOT_FOUND', 404);
  }
  if (!request.headers.has('authorization')) return failure('SESSION_REQUIRED', 401);
  const { success } = rateLimit(request, { bucket: 'delete-staging-account', maxRequests: 5, windowMs: 60_000 });
  if (!success) return failure('RATE_LIMITED', 429);
  try {
    return await deleteAccount(request);
  } catch (error) {
    console.error('Staging account deletion failed:', error?.code || error?.name || 'unknown');
    return failure('ACCOUNT_DELETION_FAILED', 500);
  }
}
