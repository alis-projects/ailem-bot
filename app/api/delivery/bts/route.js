// BTS delivery estimate for checkout (server side; credentials never leave the server).
//
//   GET  /api/delivery/bts                 → { regions: [{ code, name }] }
//   GET  /api/delivery/bts?regionCode=XX   → { cities: [{ code, name, hasOffice }] }
//   POST /api/delivery/bts { items, receiverCityCode }
//        → { estimate: { branch, courier, weightKg, currency: 'UZS', approximate: true } }
//   BTS not reachable / not configured / no price → 503 { error: 'BTS_UNAVAILABLE', message }
//
// The weight comes from the live catalog through priceOrder (same rule as the
// order: variant / product weight, 0.5 kg default per unit), never from the
// browser. The estimate is only shown; the order total never includes it and
// a missing estimate is never reported as 0.
import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { priceOrder, PricingError, MAX_LINES } from '../../../../src/lib/orderPricing';
import { btsClient, BtsUnavailable } from '../../../../src/lib/btsClient';
import { BTS_UNAVAILABLE_MESSAGE } from '../../../../src/utils/deliveryCharge';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unavailable = (e) => {
  if (e instanceof BtsUnavailable) console.warn('bts estimate unavailable:', e.reason, e.detail || '');
  else console.error('bts estimate failed:', e?.message);
  return NextResponse.json({ error: 'BTS_UNAVAILABLE', message: BTS_UNAVAILABLE_MESSAGE }, { status: 503, headers: NO_STORE });
};

// directory cache (regions / cities change rarely)
const DIR_TTL_MS = 6 * 60 * 60 * 1000;
const dirCache = new Map();
async function cached(key, load) {
  const hit = dirCache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await load();
  dirCache.set(key, { value, until: Date.now() + DIR_TTL_MS });
  return value;
}

export async function GET(request) {
  const { success } = rateLimit(request, { maxRequests: 60, windowMs: 60_000, bucket: 'bts-dir' });
  if (!success) return NextResponse.json({ error: 'RATE_LIMITED' }, { status: 429, headers: NO_STORE });
  const regionCode = new URL(request.url).searchParams.get('regionCode');
  try {
    const client = btsClient();
    if (regionCode) return NextResponse.json({ cities: await cached(`c:${regionCode}`, () => client.cities(regionCode)) }, { headers: NO_STORE });
    return NextResponse.json({ regions: await cached('r', () => client.regions()) }, { headers: NO_STORE });
  } catch (e) {
    return unavailable(e);
  }
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function parseLines(items) {
  if (!Array.isArray(items) || items.length === 0) throw new PricingError('EMPTY_CART', "Savat bo'sh");
  if (items.length > MAX_LINES) throw new PricingError('TOO_MANY_LINES', "Juda ko'p mahsulot");
  return items.map(i => ({
    productId: typeof i?.productId === 'string' && UUID_RE.test(i.productId) ? i.productId : null,
    variantId: str(i?.variantId, 100) || null,
    color: str(i?.color, 100) || null,
    size: str(i?.size, 100) || null,
    quantity: i?.quantity
  }));
}

export async function POST(request) {
  const { success } = rateLimit(request, { maxRequests: 20, windowMs: 60_000, bucket: 'bts-estimate' });
  if (!success) return NextResponse.json({ error: 'RATE_LIMITED' }, { status: 429, headers: NO_STORE });
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'BAD_REQUEST' }, { status: 400, headers: NO_STORE }); }
  const receiverCityCode = str(body?.receiverCityCode, 20);
  if (!/^[0-9A-Za-z-]{1,20}$/.test(receiverCityCode)) return NextResponse.json({ error: 'BAD_CITY' }, { status: 400, headers: NO_STORE });

  let weightKg;
  try {
    const lines = parseLines(body?.items);
    const ids = [...new Set(lines.map(l => l.productId).filter(Boolean))];
    const supabase = createServerSupabaseClient();
    const { data, error } = ids.length
      ? await supabase.from('products').select('id, name, price, visible, variants, volume_pricing, weight, image, stock').in('id', ids)
      : { data: [], error: null };
    if (error) throw error;
    weightKg = priceOrder({ lines, products: data, delivery: { courier: 'BTS' } }).totalWeight;
  } catch (e) {
    if (e instanceof PricingError) return NextResponse.json({ error: e.code, message: e.message }, { status: e.code === 'OUT_OF_STOCK' ? 409 : 400, headers: NO_STORE });
    console.error('bts estimate: cart failed', e?.message);
    return NextResponse.json({ error: 'SERVER_ERROR' }, { status: 500, headers: NO_STORE });
  }

  try {
    const { branch, courier } = await btsClient().estimate({ receiverCityCode, weightKg });
    return NextResponse.json({ estimate: { branch, courier, weightKg, currency: 'UZS', approximate: true } }, { headers: NO_STORE });
  } catch (e) {
    return unavailable(e);
  }
}
