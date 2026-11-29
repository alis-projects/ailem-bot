import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { getSessionUser } from '../../../../src/lib/customerSession';

// GET /api/me/reviews — the signed-in customer's own reviews, including those
// still waiting for moderation (the public catalog only has approved ones).
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return NextResponse.json({ reviews: [] }, { status: 401 });
    const { data, error } = await supabase
      .from('reviews')
      .select('id, product_id, order_id, user_id, user_name, rating, comment, images, verified, approved, created_at, products:product_id (name, image)')
      .eq('user_id', customer.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    const reviews = (data || []).map(({ products, ...r }) => ({ ...r, product_name: products?.name || null, product_image: products?.image || null }));
    return NextResponse.json({ reviews }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('me/reviews GET:', err?.message);
    return NextResponse.json({ error: 'failed' }, { status: 500 });
  }
}
