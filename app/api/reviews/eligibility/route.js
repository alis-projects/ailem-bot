import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { wrongCustomer } from '../../../../src/lib/http/customerOwner';
import { getSessionUser } from '../../../../src/lib/customerSession';
import { isUuid, reviewEligibility } from '../../../../src/lib/reviewPhotos';

// GET /api/reviews/eligibility?productId=<uuid> — what the review block of a
// product page tells THIS visitor (Sharhlar audit item 6). Same rule as
// POST /api/reviews and /api/review-photos (reviewEligibility):
//   { state: 'login' }         — no customer session
//   { state: 'can_write' }     — a delivered / completed order with the product, no review yet
//   { state: 'pending' }       — own review waiting for moderation
//   { state: 'published' }     — own review approved
//   { state: 'not_received' }  — no delivered / completed order with the product
// Only the state is returned — no order, review or customer data — and only to
// a page that shows this customer (src/lib/http/customerOwner.js: 409 / 400).
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export async function GET(request) {
  const { success } = rateLimit(request, { maxRequests: 60, windowMs: 60_000, bucket: 'review-eligibility' });
  if (!success) return reply({ error: 'RATE_LIMITED' }, 429);
  const productId = new URL(request.url).searchParams.get('productId') || '';
  if (!isUuid(productId)) return reply({ error: 'invalid_product' }, 400);
  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return reply({ state: 'login' });
    const wrong = wrongCustomer(request, customer);
    if (wrong) return reply({ error: wrong.code, message: wrong.message }, wrong.status);

    // an own review is shown by its status, whatever happened to the order since
    const { data: own, error } = await supabase.from('reviews').select('approved')
      .eq('user_id', customer.id).eq('product_id', productId)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    if (own) return reply({ state: own.approved === true ? 'published' : 'pending' });

    // otherwise exactly the check POST /api/reviews makes before accepting a review
    const allowed = await reviewEligibility(supabase, customer, productId);
    if (allowed.ok) return reply({ state: 'can_write' });
    if (allowed.error === 'purchase_required') return reply({ state: 'not_received' });
    if (allowed.error === 'already_reviewed') return reply({ state: 'pending' }); // created meanwhile
    return reply({ error: 'failed' }, 500);
  } catch (err) {
    console.error('reviews/eligibility GET:', err?.message);
    return reply({ error: 'failed' }, 500);
  }
}
