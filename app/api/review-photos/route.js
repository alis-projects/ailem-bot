import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';
import { wrongCustomer } from '../../../src/lib/http/customerOwner';
import { rateLimit } from '../../../src/lib/rate-limit';
import { getSessionUser } from '../../../src/lib/customerSession';
import {
  REVIEW_PHOTO_BUCKET, REVIEW_PHOTO_MAX_BYTES, REVIEW_PHOTO_MAX_BODY, REVIEW_PHOTOS_PENDING_MAX,
  isUuid, reviewEligibility, sniffImage, reencodeImage, readBodyLimited, reviewPhotoUrl
} from '../../../src/lib/reviewPhotos';

// POST /api/review-photos — multipart: file, productId
// A signed-in customer who may review this product (delivered order, no
// review yet) uploads one photo for that review.
//
// Order of checks — nothing large is read before the cheap ones pass:
//   1. rate limit; Content-Length (if sent) ≤ REVIEW_PHOTO_MAX_BODY
//   2. session (401) of the customer the page shows (409 CUSTOMER_CHANGED) —
//      the body is not read for strangers
//   3. body read with a hard cap of REVIEW_PHOTO_MAX_BODY (also without or
//      with a wrong Content-Length), then parsed
//   4. right to review (403 / 409), pending photos limit
//   5. file ≤ 5 MB, format by bytes (JPEG / PNG / WebP), decoded with a
//      pixel limit and encoded again (no metadata, ≤ 2048 px), private bucket
//   → 200 { photo: { id, url } }
//   401 login_required · 403 purchase_required · 409 already_reviewed
//   413 too_large · 415 unsupported_type · 422 too_many_pixels
//   429 too_many_photos / rate limit
export const dynamic = 'force-dynamic';

const fail = (error, status) => NextResponse.json({ error }, { status });

export async function POST(request) {
  const { success } = rateLimit(request, { maxRequests: 20, windowMs: 60_000, bucket: 'review-photos' });
  if (!success) return fail('rate_limited', 429);

  const contentType = request.headers.get('content-type') || '';
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) return fail('invalid_form', 400);
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > REVIEW_PHOTO_MAX_BODY) return fail('too_large', 413);

  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return fail('login_required', 401);
    const wrong = wrongCustomer(request, customer);
    if (wrong) return fail(wrong.code, wrong.status);

    const body = await readBodyLimited(request, REVIEW_PHOTO_MAX_BODY);
    if (!body) return fail('too_large', 413);
    let form;
    try {
      form = await new Request('http://local/upload', { method: 'POST', headers: { 'content-type': contentType }, body }).formData();
    } catch {
      return fail('invalid_form', 400);
    }
    const productId = form.get('productId');
    const file = form.get('file');
    if (!isUuid(productId)) return fail('invalid_product', 400);
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') return fail('file_required', 400);
    if (file.size > REVIEW_PHOTO_MAX_BYTES) return fail('too_large', 413);

    const allowed = await reviewEligibility(supabase, customer, productId);
    if (!allowed.ok) return fail(allowed.error, allowed.status);

    const { count, error: cErr } = await supabase.from('review_photos')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', customer.id).eq('product_id', productId).is('review_id', null);
    if (cErr) throw cErr;
    if ((count || 0) >= REVIEW_PHOTOS_PENDING_MAX) return fail('too_many_photos', 429);

    const raw = new Uint8Array(await file.arrayBuffer());
    if (raw.length === 0) return fail('file_required', 400);
    const kind = sniffImage(raw);
    if (!kind) return fail('unsupported_type', 415);
    const image = await reencodeImage(raw, kind);
    if (!image.ok) return fail(image.error, image.error === 'too_many_pixels' ? 422 : 415);

    const id = randomUUID();
    const objectPath = `${customer.id}/${id}.${image.ext}`;
    const { error: upErr } = await supabase.storage.from(REVIEW_PHOTO_BUCKET)
      .upload(objectPath, image.bytes, { contentType: image.mime, upsert: false, cacheControl: '3600' });
    if (upErr) throw upErr;

    const { error: insErr } = await supabase.from('review_photos').insert({
      id, user_id: customer.id, product_id: productId, object_path: objectPath, mime_type: image.mime, size_bytes: image.bytes.length
    });
    if (insErr) {
      await supabase.storage.from(REVIEW_PHOTO_BUCKET).remove([objectPath]).catch(() => {});
      throw insErr;
    }
    return NextResponse.json({ photo: { id, url: reviewPhotoUrl(id) } });
  } catch (err) {
    console.error('review-photos POST:', err?.message);
    return fail('failed', 500);
  }
}
