import { NextResponse } from 'next/server';
import { withAdmin } from '../../../../../src/lib/http/auth';
import { jsonError } from '../../../../../src/lib/http/response';
import { cleanupReviewPhotos } from '../../../../../src/lib/reviewPhotoCleanup';

// POST /api/admin/review-photos/cleanup — admins only (Authorization: Bearer
// <admin access token>). Body: { apply?: boolean }.
//   apply missing / false → dry run: counts only, nothing changes
//   apply === true        → removes unattached review photos older than 24 h
//                           and files without a row (bucket «review-photos» only)
// Response: counts and errors — no file names, customer ids or photos.
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const POST = withAdmin(async (request, { supabase }) => {
  let body = {};
  try { body = await request.json(); } catch { /* empty body = dry run */ }
  try {
    const report = await cleanupReviewPhotos(supabase, { apply: body?.apply === true });
    return NextResponse.json({ report }, { status: report.errors.length ? 207 : 200, headers: NO_STORE });
  } catch (err) {
    console.error('review-photos cleanup:', err?.message);
    return jsonError('failed', 500, { headers: NO_STORE });
  }
}, {
  onDenied: (status) => jsonError(status === 403 ? 'forbidden' : 'unauthorized', status, { headers: NO_STORE }),
});
