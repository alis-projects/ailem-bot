import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';
import { rateLimit } from '../../../src/lib/rate-limit';
import { getSessionUser } from '../../../src/lib/customerSession';

// POST /api/reviews — a signed-in customer reviews a product they received.
//
// The server decides who wrote it (session cookie), whether the purchase is
// real (a delivered / completed order of this customer with the product) and
// that the review waits for moderation (approved = false). Clients cannot
// write public.reviews directly (secure-reviews-delivery.sql).
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECEIVED = ['delivered', 'completed'];
const itemProductId = (it) => String(it?.productId ?? it?.product_id ?? it?.id ?? '');

export async function POST(request) {
  const { success } = rateLimit(request, { maxRequests: 10, windowMs: 60_000, bucket: 'reviews' });
  if (!success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });

  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }
  const productId = typeof body?.productId === 'string' ? body.productId : '';
  const orderId = typeof body?.orderId === 'string' && UUID_RE.test(body.orderId) ? body.orderId : null;
  const rating = Number(body?.rating);
  const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';
  if (!UUID_RE.test(productId)) return NextResponse.json({ error: 'invalid_product' }, { status: 400 });
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return NextResponse.json({ error: 'invalid_rating' }, { status: 400 });
  if (comment.length < 10 || comment.length > 2000) return NextResponse.json({ error: 'invalid_comment' }, { status: 400 });

  // only photos already in this project's public storage
  const storagePrefix = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/`;
  const images = (Array.isArray(body?.images) ? body.images : [])
    .filter((u) => typeof u === 'string' && u.startsWith(storagePrefix) && u.length < 1000)
    .slice(0, 5);

  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return NextResponse.json({ error: 'login_required' }, { status: 401 });

    const { data: orders, error: oErr } = await supabase
      .from('orders').select('id, items, status').eq('user_id', String(customer.id)).in('status', RECEIVED);
    if (oErr) throw oErr;
    const bought = (orders || []).filter((o) => (Array.isArray(o.items) ? o.items : []).some((it) => itemProductId(it) === productId));
    if (!bought.length) return NextResponse.json({ error: 'purchase_required' }, { status: 403 });
    const order = (orderId && bought.find((o) => o.id === orderId)) || bought[0];

    const { count, error: dErr } = await supabase
      .from('reviews').select('id', { count: 'exact', head: true }).eq('user_id', customer.id).eq('product_id', productId);
    if (dErr) throw dErr;
    if (count) return NextResponse.json({ error: 'already_reviewed' }, { status: 409 });

    const { data, error } = await supabase.from('reviews').insert({
      product_id: productId,
      order_id: order.id,
      user_id: customer.id,
      user_name: String(customer.name || 'Mijoz').slice(0, 100),
      rating,
      comment,
      images,
      verified: true,
      approved: false
    }).select('id, product_id, order_id, user_id, user_name, rating, comment, images, verified, approved, created_at').single();
    if (error) throw error;
    return NextResponse.json({ review: data });
  } catch (err) {
    console.error('reviews POST:', err?.message);
    return NextResponse.json({ error: 'failed' }, { status: 500 });
  }
}
