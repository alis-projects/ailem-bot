import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';
import { rateLimit } from '../../../src/lib/rate-limit';
import { getSessionUser } from '../../../src/lib/customerSession';
import {
  REVIEW_PHOTO_BUCKET, REVIEW_PHOTO_MAX_BYTES, REVIEW_PHOTOS_PENDING_MAX,
  isUuid, reviewEligibility, sniffImage, stripMetadata, reviewPhotoUrl
} from '../../../src/lib/reviewPhotos';

// POST /api/review-photos — multipart: file, productId
// A signed-in customer who may review this product (delivered order, no
// review yet) uploads one photo for that review. The server checks the size
// and the real format (JPEG / PNG / WebP by the file's bytes), removes
// metadata and stores it in the private review-photos bucket.
//   → 200 { photo: { id, url } }
//   401 login_required · 403 purchase_required · 409 already_reviewed
//   413 too_large · 415 unsupported_type · 429 too_many_photos / rate limit
export const dynamic = 'force-dynamic';

export async function POST(request) {
  const { success } = rateLimit(request, { maxRequests: 20, windowMs: 60_000, bucket: 'review-photos' });
  if (!success) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > REVIEW_PHOTO_MAX_BYTES + 64 * 1024) return NextResponse.json({ error: 'too_large' }, { status: 413 });

  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return NextResponse.json({ error: 'login_required' }, { status: 401 });

    let form;
    try { form = await request.formData(); } catch { return NextResponse.json({ error: 'invalid_form' }, { status: 400 }); }
    const productId = form.get('productId');
    const file = form.get('file');
    if (!isUuid(productId)) return NextResponse.json({ error: 'invalid_product' }, { status: 400 });
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') return NextResponse.json({ error: 'file_required' }, { status: 400 });
    if (file.size > REVIEW_PHOTO_MAX_BYTES) return NextResponse.json({ error: 'too_large' }, { status: 413 });

    const allowed = await reviewEligibility(supabase, customer, productId);
    if (!allowed.ok) return NextResponse.json({ error: allowed.error }, { status: allowed.status });

    const { count, error: cErr } = await supabase.from('review_photos')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', customer.id).eq('product_id', productId).is('review_id', null);
    if (cErr) throw cErr;
    if ((count || 0) >= REVIEW_PHOTOS_PENDING_MAX) return NextResponse.json({ error: 'too_many_photos' }, { status: 429 });

    const raw = new Uint8Array(await file.arrayBuffer());
    if (raw.length === 0) return NextResponse.json({ error: 'file_required' }, { status: 400 });
    if (raw.length > REVIEW_PHOTO_MAX_BYTES) return NextResponse.json({ error: 'too_large' }, { status: 413 });
    const kind = sniffImage(raw);
    if (!kind) return NextResponse.json({ error: 'unsupported_type' }, { status: 415 });
    const clean = stripMetadata(raw, kind.mime);
    if (!clean || clean.length === 0) return NextResponse.json({ error: 'unsupported_type' }, { status: 415 });

    const id = randomUUID();
    const objectPath = `${customer.id}/${id}.${kind.ext}`;
    const { error: upErr } = await supabase.storage.from(REVIEW_PHOTO_BUCKET)
      .upload(objectPath, clean, { contentType: kind.mime, upsert: false, cacheControl: '3600' });
    if (upErr) throw upErr;

    const { error: insErr } = await supabase.from('review_photos').insert({
      id, user_id: customer.id, product_id: productId, object_path: objectPath, mime_type: kind.mime, size_bytes: clean.length
    });
    if (insErr) {
      await supabase.storage.from(REVIEW_PHOTO_BUCKET).remove([objectPath]).catch(() => {});
      throw insErr;
    }
    return NextResponse.json({ photo: { id, url: reviewPhotoUrl(id) } });
  } catch (err) {
    console.error('review-photos POST:', err?.message);
    return NextResponse.json({ error: 'failed' }, { status: 500 });
  }
}
