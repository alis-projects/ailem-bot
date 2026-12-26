import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';
import { wrongCustomer } from '../../../src/lib/http/customerOwner';
import { rateLimit } from '../../../src/lib/rate-limit';
import { getSessionUser } from '../../../src/lib/customerSession';
import { REVIEW_PHOTOS_PER_REVIEW, isUuid, reviewEligibility, reviewPhotoUrl } from '../../../src/lib/reviewPhotos';

// POST /api/reviews — a signed-in customer reviews a product they received.
//
// The server decides who wrote it (session cookie, which must belong to the
// customer the page shows: src/lib/http/customerOwner.js), whether the purchase is
// real (a delivered / completed order of this customer with the product) and
// that the review waits for moderation (approved = false). Clients cannot
// write public.reviews directly (secure-reviews-delivery.sql).
//
// Photos: `photoIds` — ids returned by POST /api/review-photos. Only photos
// this customer uploaded for this product and not attached to a review yet
// are accepted; anything else refuses the whole review (invalid_photo).
// Links (`images`) are no longer accepted.
export const dynamic = 'force-dynamic';

export async function POST(request) {
  const { success } = rateLimit(request, { maxRequests: 10, windowMs: 60_000, bucket: 'reviews' });
  if (!success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });

  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }
  const productId = typeof body?.productId === 'string' ? body.productId : '';
  // which of the customer's own orders to link; only used to pick among them
  const orderId = typeof body?.orderId === 'string' && body.orderId.length <= 100 ? body.orderId : null;
  const rating = Number(body?.rating);
  const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';
  if (!isUuid(productId)) return NextResponse.json({ error: 'invalid_product' }, { status: 400 });
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return NextResponse.json({ error: 'invalid_rating' }, { status: 400 });
  if (comment.length < 10 || comment.length > 2000) return NextResponse.json({ error: 'invalid_comment' }, { status: 400 });
  if (Array.isArray(body?.images) && body.images.length > 0) return NextResponse.json({ error: 'invalid_photo' }, { status: 400 });
  const rawIds = body?.photoIds === undefined || body?.photoIds === null ? [] : body.photoIds;
  if (!Array.isArray(rawIds) || rawIds.length > REVIEW_PHOTOS_PER_REVIEW || !rawIds.every(isUuid)) {
    return NextResponse.json({ error: 'invalid_photo' }, { status: 400 });
  }
  const photoIds = [...new Set(rawIds.map((s) => s.toLowerCase()))];

  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return NextResponse.json({ error: 'login_required' }, { status: 401 });
    const wrong = wrongCustomer(request, customer);
    if (wrong) return NextResponse.json({ error: wrong.code, message: wrong.message }, { status: wrong.status });

    const allowed = await reviewEligibility(supabase, customer, productId);
    if (!allowed.ok) return NextResponse.json({ error: allowed.error }, { status: allowed.status });
    const order = (orderId && allowed.orders.find((o) => o.id === orderId)) || allowed.orders[0];

    if (photoIds.length) {
      const { data: own, error: pErr } = await supabase.from('review_photos').select('id')
        .in('id', photoIds).eq('user_id', customer.id).eq('product_id', productId).is('review_id', null);
      if (pErr) throw pErr;
      if ((own || []).length !== photoIds.length) return NextResponse.json({ error: 'invalid_photo' }, { status: 400 });
    }

    const { data, error } = await supabase.from('reviews').insert({
      product_id: productId,
      order_id: order.id,
      user_id: customer.id,
      user_name: String(customer.name || 'Mijoz').slice(0, 100),
      rating,
      comment,
      images: photoIds.map(reviewPhotoUrl),
      verified: true,
      approved: false
    }).select('id, product_id, order_id, user_id, user_name, rating, comment, images, verified, approved, created_at').single();
    if (error) throw error;

    if (photoIds.length) {
      // attach only photos that are still free; if one was taken meanwhile,
      // the review is withdrawn so it never carries a photo it does not own
      const { data: attached, error: aErr } = await supabase.from('review_photos').update({ review_id: data.id })
        .in('id', photoIds).eq('user_id', customer.id).eq('product_id', productId).is('review_id', null).select('id');
      if (aErr || (attached || []).length !== photoIds.length) {
        await supabase.from('review_photos').update({ review_id: null }).eq('review_id', data.id);
        await supabase.from('reviews').delete().eq('id', data.id);
        if (aErr) throw aErr;
        return NextResponse.json({ error: 'invalid_photo' }, { status: 409 });
      }
    }
    return NextResponse.json({ review: data });
  } catch (err) {
    console.error('reviews POST:', err?.message);
    return NextResponse.json({ error: 'failed' }, { status: 500 });
  }
}
