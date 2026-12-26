import { NextResponse } from 'next/server';
import { withCustomer } from '../../../../src/lib/http/auth';
import { wrongCustomer } from '../../../../src/lib/http/customerOwner';
import { jsonError } from '../../../../src/lib/http/response';

// GET /api/me/reviews — the signed-in customer's own reviews, including those
// still waiting for moderation (the public catalog only has approved ones).
// Only for the customer the page shows, header X-Ailem-Customer
// (src/lib/http/customerOwner.js): 409 CUSTOMER_CHANGED, 400 CUSTOMER_REQUIRED.
export const dynamic = 'force-dynamic';

const loadReviews = withCustomer(async (request, { supabase, customer }) => {
  const wrong = wrongCustomer(request, customer);
  if (wrong) return jsonError(wrong.code, wrong.status, { body: { message: wrong.message } });
  const { data, error } = await supabase
    .from('reviews')
    .select('id, product_id, order_id, user_id, user_name, rating, comment, images, verified, approved, created_at, products:product_id (name, image)')
    .eq('user_id', customer.id)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const reviews = (data || []).map(({ products, ...r }) => ({ ...r, product_name: products?.name || null, product_image: products?.image || null }));
  return NextResponse.json({ reviews }, { headers: { 'Cache-Control': 'no-store' } });
}, {
  noStore: true,
  onMissing: () => NextResponse.json({ reviews: [] }, { status: 401 }),
});

export async function GET(request) {
  try {
    return await loadReviews(request);
  } catch (err) {
    console.error('me/reviews GET:', err?.message);
    return jsonError('failed', 500);
  }
}
