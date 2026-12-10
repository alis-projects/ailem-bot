import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { getSessionUser } from '../../../../src/lib/customerSession';
import { checkAdmin } from '../../../../src/lib/adminAuth';
import { REVIEW_PHOTO_BUCKET, isUuid } from '../../../../src/lib/reviewPhotos';

// GET /api/review-photos/<id> — the photo file.
//   * photo of an APPROVED review: everyone (cacheable)
//   * otherwise only its author (session cookie) or an admin
//     (Authorization: Bearer <admin access token>), never cached
//   * anything else: 404 (no hint whether the photo exists)
export const dynamic = 'force-dynamic';

const notFound = () => NextResponse.json({ error: 'not_found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request, { params }) {
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const { data: photo, error } = await supabase.from('review_photos')
      .select('id, user_id, object_path, mime_type, review_id, reviews:review_id (approved)')
      .eq('id', id).maybeSingle();
    if (error) throw error;
    if (!photo) return notFound();

    const isPublic = photo.review_id && photo.reviews?.approved === true;
    if (!isPublic) {
      let allowed = false;
      const customer = await getSessionUser(request, supabase).catch(() => null);
      if (customer && String(customer.id) === String(photo.user_id)) allowed = true;
      if (!allowed && request.headers.get('authorization')) {
        const admin = await checkAdmin(request, supabase);
        allowed = !admin.status;
      }
      if (!allowed) return notFound();
    }

    const { data: blob, error: dlErr } = await supabase.storage.from(REVIEW_PHOTO_BUCKET).download(photo.object_path);
    if (dlErr || !blob) return notFound();
    return new NextResponse(blob, {
      headers: {
        'Content-Type': photo.mime_type,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': isPublic ? 'public, max-age=3600' : 'private, no-store'
      }
    });
  } catch (err) {
    console.error('review-photos GET:', err?.message);
    return NextResponse.json({ error: 'failed' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
