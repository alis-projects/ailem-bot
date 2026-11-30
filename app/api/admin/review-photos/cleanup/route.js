import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../../src/lib/supabase-server';
import { checkAdmin } from '../../../../../src/lib/adminAuth';
import { cleanupReviewPhotos } from '../../../../../src/lib/reviewPhotoCleanup';

// POST /api/admin/review-photos/cleanup — admins only (Authorization: Bearer
// <admin access token>). Body: { apply?: boolean }.
//   apply missing / false → dry run: counts only, nothing changes
//   apply === true        → removes unattached review photos older than 24 h
//                           and files without a row (bucket «review-photos» only)
// Response: counts and errors — no file names, customer ids or photos.
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request) {
  const supabase = createServerSupabaseClient({ noStore: true });
  const admin = await checkAdmin(request, supabase);
  if (admin.status) return NextResponse.json({ error: admin.status === 403 ? 'forbidden' : 'unauthorized' }, { status: admin.status, headers: NO_STORE });
  let body = {};
  try { body = await request.json(); } catch { /* empty body = dry run */ }
  try {
    const report = await cleanupReviewPhotos(supabase, { apply: body?.apply === true });
    return NextResponse.json({ report }, { status: report.errors.length ? 207 : 200, headers: NO_STORE });
  } catch (err) {
    console.error('review-photos cleanup:', err?.message);
    return NextResponse.json({ error: 'failed' }, { status: 500, headers: NO_STORE });
  }
}
