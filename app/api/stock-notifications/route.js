import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';
import { rateLimit } from '../../../src/lib/rate-limit';
import { getSessionUser } from '../../../src/lib/customerSession';

// "Notify me when back in stock" for the signed-in customer.
//
// The customer is taken from the httpOnly session cookie (ailem_session),
// never from the request: nobody can read, add or remove another customer's
// subscriptions. stock_notifications itself is admin-only
// (secure-walkin-stock-notifications.sql); this route uses the service role.
//
//   GET    ?product_id=…&color=…&size=…   → { subscribed }
//   POST   { productId, color, size }      → { subscribed: true, alreadySubscribed }
//   DELETE { productId, color, size }      → { subscribed: false }
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const variantValue = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 100) : null);

function readTarget(src) {
  const productId = typeof src.productId === 'string' ? src.productId : '';
  if (!UUID_RE.test(productId)) return null;
  return { productId, color: variantValue(src.color), size: variantValue(src.size) };
}

// rows of this customer for exactly this product + variant
function scoped(query, userId, t) {
  let q = query.eq('user_id', userId).eq('product_id', t.productId);
  q = t.color === null ? q.is('variant_color', null) : q.eq('variant_color', t.color);
  q = t.size === null ? q.is('variant_size', null) : q.eq('variant_size', t.size);
  return q;
}

async function body(request) {
  try { return await request.json(); } catch { return null; }
}

export async function GET(request) {
  const sp = new URL(request.url).searchParams;
  const t = readTarget({ productId: sp.get('product_id'), color: sp.get('color'), size: sp.get('size') });
  if (!t) return NextResponse.json({ error: 'Invalid product' }, { status: 400 });
  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return NextResponse.json({ subscribed: false }, { headers: { 'Cache-Control': 'no-store' } });
    const { data, error } = await scoped(supabase.from('stock_notifications').select('id'), customer.id, t)
      .eq('notified', false).limit(1);
    if (error) throw error;
    return NextResponse.json({ subscribed: (data || []).length > 0 }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('stock-notifications GET:', err?.message);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}

export async function POST(request) {
  const { success } = rateLimit(request, { maxRequests: 30, windowMs: 60_000, bucket: 'stock-notifications' });
  if (!success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  const t = readTarget((await body(request)) || {});
  if (!t) return NextResponse.json({ error: 'Invalid product' }, { status: 400 });
  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return NextResponse.json({ error: 'Login required' }, { status: 401 });

    const { data: product, error: pErr } = await supabase
      .from('products').select('id, visible').eq('id', t.productId).maybeSingle();
    if (pErr) throw pErr;
    if (!product || product.visible === false) return NextResponse.json({ error: 'Invalid product' }, { status: 404 });

    // an already sent (notified) subscription is renewed
    const { data: existing, error: eErr } = await scoped(supabase.from('stock_notifications').select('id, notified'), customer.id, t).limit(1);
    if (eErr) throw eErr;
    if (existing?.length) {
      if (!existing[0].notified) return NextResponse.json({ subscribed: true, alreadySubscribed: true });
      const { error: uErr } = await supabase.from('stock_notifications')
        .update({ notified: false, created_at: new Date().toISOString() }).eq('id', existing[0].id);
      if (uErr) throw uErr;
      return NextResponse.json({ subscribed: true, alreadySubscribed: false });
    }

    const { error } = await supabase.from('stock_notifications').insert({
      user_id: customer.id, product_id: t.productId, variant_color: t.color, variant_size: t.size, notified: false
    });
    if (error && error.code !== '23505') throw error;
    return NextResponse.json({ subscribed: true, alreadySubscribed: error?.code === '23505' });
  } catch (err) {
    console.error('stock-notifications POST:', err?.message);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}

export async function DELETE(request) {
  const t = readTarget((await body(request)) || {});
  if (!t) return NextResponse.json({ error: 'Invalid product' }, { status: 400 });
  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    const customer = await getSessionUser(request, supabase);
    if (!customer) return NextResponse.json({ error: 'Login required' }, { status: 401 });
    const { error } = await scoped(supabase.from('stock_notifications').delete(), customer.id, t);
    if (error) throw error;
    return NextResponse.json({ subscribed: false });
  } catch (err) {
    console.error('stock-notifications DELETE:', err?.message);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
