import { UUID_RE } from './http/request';
// Server-side request handling shared by POST /api/orders (quote/create) and
// POST /api/cart/quote, so both price a cart by the same rules
// (src/lib/orderPricing.js) from the same live data. Everything here only
// READS the database.
import { PricingError, SELF_PICKUP_COURIER, MAX_LINES } from './orderPricing';

const SELF_PICKUP_ADDRESS = 'Yunusobod-19, 44 dom, Toshkent';
export const TASHKENT_DISTRICTS = ['Bektemir', 'Chilonzor', 'Mirobod', "Mirzo Ulug'bek", 'Sergeli', 'Shayxontohur', 'Uchtepa', 'Yashnobod', 'Yakkasaroy', 'Yunusobod', 'Olmazor'];

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Normalise the delivery choice. Address details are the buyer's; anything
// that affects the price (courier, pickup point/state) is checked here.
// requireContact: false (cart quote) checks only what sets the price: the
// courier and, for other couriers, the pickup point.
export async function resolveDelivery(supabase, d, { requireContact = true } = {}) {
  const courier = str(d?.courier, 100);
  const fullName = str(d?.fullName, 200);
  const phone = str(d?.phone, 40);
  if (!courier) throw new PricingError('BAD_DELIVERY', 'Yetkazib berish turi tanlanmagan');
  if (requireContact && (!fullName || !phone)) throw new PricingError('BAD_DELIVERY', 'Ism va telefon kiritilishi shart');

  if (courier === SELF_PICKUP_COURIER) {
    return { pricing: { courier }, info: { courier, address: SELF_PICKUP_ADDRESS, city: 'Toshkent', state: 'Toshkent', type: 'self_pickup', fullName, phone } };
  }
  if (courier === 'Yandex') {
    const district = str(d?.district, 100);
    const address = str(d?.address, 500);
    if (requireContact && (!TASHKENT_DISTRICTS.includes(district) || !address)) throw new PricingError('BAD_DELIVERY', 'Tuman va manzil kiritilishi shart');
    return { pricing: { courier }, info: { courier, district, address, city: 'Tashkent', state: 'Tashkent Region', type: 'home_delivery', fullName, phone } };
  }
  const isBts = courier === 'BTS';
  const pointId = d?.pickupPointId;
  if (isBts && (pointId === undefined || pointId === null || pointId === '')) {
    // The website and existing app builds still use a manual BTS address.
    const address = str(d?.address, 500);
    if (requireContact && !address) throw new PricingError('BAD_DELIVERY', 'Manzilni kiriting');
    return { pricing: { courier }, info: { courier, address, type: 'bts_delivery', fullName, phone } };
  }
  // The selected pickup point and its region come from the database.
  if (pointId === undefined || pointId === null || pointId === '') throw new PricingError('BAD_DELIVERY', 'Olib ketish punktini tanlang');
  if (isBts && (typeof pointId !== 'string' || !UUID_RE.test(pointId))) {
    throw new PricingError('BAD_DELIVERY', 'Olib ketish punkti mavjud emas');
  }
  const { data: point, error } = await supabase.from('pickup_points').select('*').eq('id', pointId).maybeSingle();
  if (error) throw error;
  if (!point || point.courier_service !== courier || point.active === false || point.is_active === false ||
      (isBts && (point.active !== true || !str(point.state, 100)))) {
    throw new PricingError('BAD_DELIVERY', 'Olib ketish punkti mavjud emas');
  }
  const pickupPoint = {
    id: point.id, name: point.name, address: point.address, phone: point.phone,
    workingHours: point.working_hours, courierService: point.courier_service, state: point.state, city: point.city
  };
  return {
    pricing: isBts ? { courier } : { courier, state: point.state },
    info: { courier, pickupPoint, address: point.address || '', city: point.city || '', state: point.state || 'N/A',
      type: isBts ? 'bts_delivery' : 'pickup', fullName, phone }
  };
}

// allowEmpty: the cart quote answers an empty cart with an empty quote
export function parseLines(items, { allowEmpty = false } = {}) {
  if (!Array.isArray(items) || (items.length === 0 && !allowEmpty)) throw new PricingError('EMPTY_CART', "Savat bo'sh");
  if (items.length > MAX_LINES) throw new PricingError('TOO_MANY_LINES', "Juda ko'p mahsulot");
  return items.map(i => ({
    productId: typeof i?.productId === 'string' && UUID_RE.test(i.productId) ? i.productId : null,
    // A permanent variant id from the cart (validated against the product in
    // priceOrder; anything that is not an id of THIS product is refused)
    variantId: str(i?.variantId, 100) || null,
    color: str(i?.color, 100) || null,
    size: str(i?.size, 100) || null,
    quantity: i?.quantity
  }));
}

// Live catalog rows for the lines, the courier's rates (other couriers
// only) and the bonus settings.
export async function loadPricingData(supabase, lines, courier) {
  const ids = [...new Set(lines.map(l => l.productId).filter(Boolean))];
  const [productsRes, ratesRes, settingsRes] = await Promise.all([
    ids.length
      ? supabase.from('products').select('id, name, price, visible, variants, weight, image, stock').in('id', ids)
      : Promise.resolve({ data: [], error: null }),
    courier
      ? supabase.from('shipping_rates').select('courier, state, first_kg, additional_kg, payment_type').eq('courier', courier)
      : Promise.resolve({ data: [], error: null }),
    supabase.from('app_settings').select('bonus_config').eq('id', 1).maybeSingle()
  ]);
  for (const r of [productsRes, ratesRes, settingsRes]) if (r.error) throw r.error;
  return { products: productsRes.data || [], shippingRates: ratesRes.data || [], bonusConfig: settingsRes.data?.bonus_config || null };
}

// The balance order creation would price with, without changing anything:
// Creation first runs expire_unpaid_orders(), which rejects the buyer's
// unpaid orders older than 24 h and returns their held points to the
// balance. Here those points are only added up, by the read-only SQL
// function cart_bonus_balance (supabase-migrations/add-cart-bonus-balance.sql).
// The balance and the held reservations are read in ONE statement, so one
// snapshot: a reservation released by a concurrent expire_unpaid_orders()
// is counted exactly once (never 20 on the account + 30 returned shown as 20).
export async function readBonusBalance(supabase, user) {
  if (!user?.id) return 0;
  const { data, error } = await supabase.rpc('cart_bonus_balance', { p_user_id: user.id });
  if (error) throw error;
  return Math.max(0, Math.floor(Number(data) || 0));
}
