// Server-authoritative order pricing (audit 2026-11-25, finding 2).
//
// Pure function: given the buyer's requested lines and LIVE catalog data read
// on the server, compute every amount stored on the order. Nothing the
// browser says about prices, fees or totals is used. The rules mirror what
// checkout showed before (CheckoutPage / CartContext / volumePricing.js):
//
//   variant      by product + variant_id when the line carries variantId (no
//                name fallback); by colour + size for old lines without it
//   unit price   variant.price when > 0, else product.price (the sale price)
//   volume tiers variant.volume_pricing when non-empty, else product's; items
//                whose first tier has the same min_qty share their combined
//                quantity (calculateItemTotalWithTierGrouping)
//   weight       variant.weight || product.weight || 0.5 kg per unit
//   delivery     self-pickup: 0; BTS and Yandex: 0 and 'postpaid'; other
//                couriers require a rate for the pickup point's state.
//                Postpaid rates are stored outside the payable total.
//   bonus        at most 20% of the subtotal, at most the buyer's balance in
//                the database; 1 point = bonus_config.pointValue UZS (default 1)
//   total        subtotal - bonus discount + (prepaid ? delivery fee : 0)
//   stock        the summed quantity per product/variant must not exceed the
//                live stock (variant.stock for variant products, else
//                product.stock) -> OUT_OF_STOCK. Advisory: Payme
//                CreateTransaction reserves stock under row locks
//                (supabase-migrations/add-stock-reservation.sql).
import { calculateItemTotalWithTierGrouping, getEffectivePriceWithTierGrouping } from '../utils/volumePricing';
import { ownVariantPrice } from '../utils/variants';
import { calculatePickupPointFee, DELIVERY_RATE_UNAVAILABLE, findPickupPointRate, fixedDeliveryPaymentType } from '../utils/deliveryCharge';

export { SELF_PICKUP_COURIER } from '../utils/deliveryCharge';
export const MAX_LINES = 50;
export const MAX_QUANTITY = 999;
export const UNAVAILABLE_MESSAGE = "Savatdagi mahsulotlardan biri endi mavjud emas. Uni savatdan olib tashlang";
const DEFAULT_WEIGHT_KG = 0.5;

export class PricingError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'PricingError';
    this.code = code;
    this.details = details;
  }
}

const lower = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

export function findVariantById(product, variantId) {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const id = lower(variantId);
  if (!id) return null;
  return variants.find(v => v && lower(v.variant_id) === id) || null;
}

export function findLiveVariant(product, color, size) {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (!variants.length || !color || !size) return null;
  return variants.find(v => v && lower(v.color) === lower(color) && lower(v.size) === lower(size)) || null;
}

// One line of the buyer's request against live catalog data. Returns
// { r } (resolved) or { error } (the PricingError the strict path throws).
function resolveLine(line, index, byId) {
  const qty = line?.quantity;
  if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > MAX_QUANTITY) {
    return { error: new PricingError('BAD_QUANTITY', "Noto'g'ri miqdor", { index }) };
  }
  const product = byId.get(line?.productId);
  if (!product || product.visible === false) {
    // Hidden after it was put in the cart, or deleted: never orderable.
    // The answer is the SAME for both and carries nothing from the product
    // row (no name, price, stock): only which of the buyer's own lines it
    // is (index) and the id the buyer sent. The browser may name the line
    // from what the buyer's cart already stored.
    return { error: new PricingError('PRODUCT_UNAVAILABLE', UNAVAILABLE_MESSAGE, { index, productId: line?.productId ?? null }) };
  }
  const productPrice = num(product.price);
  if (!positive(productPrice)) return { error: new PricingError('PRODUCT_UNAVAILABLE', 'Mahsulot narxi yo\'q', { index, productId: product.id }) };

  const hasVariants = Array.isArray(product.variants) && product.variants.length > 0;
  // A line with variantId is resolved by product + variant_id ONLY: an
  // unknown id, an id of another product, or an id on a product without
  // variants is refused — never matched by name. A line without one (old
  // carts) is resolved by colour + size as before.
  let variant = null;
  const variantId = typeof line.variantId === 'string' && line.variantId ? line.variantId : null;
  if (variantId) {
    variant = hasVariants ? findVariantById(product, variantId) : null;
    if (!variant) return { error: new PricingError('VARIANT_UNAVAILABLE', 'Tanlangan variant mavjud emas', { index, productId: product.id }) };
  } else if (hasVariants) {
    variant = findLiveVariant(product, line.color, line.size);
    if (!variant) return { error: new PricingError('VARIANT_UNAVAILABLE', 'Tanlangan variant mavjud emas', { index, productId: product.id }) };
  }
  // Same rule as the product page (utils/variants.js): own price only when > 0
  const variantPrice = variant ? ownVariantPrice(variant) : null;
  const unitBase = variantPrice ?? productPrice;
  const volumePricing = variant?.volume_pricing?.length > 0 ? variant.volume_pricing : (product.volume_pricing?.length > 0 ? product.volume_pricing : null);
  const weight = num(variant?.weight) > 0 ? num(variant.weight) : (num(product.weight) > 0 ? num(product.weight) : DEFAULT_WEIGHT_KG);
  const stockSource = variant ? variant.stock : product.stock;
  const available = Number.isFinite(num(stockSource)) ? Math.max(0, Math.floor(num(stockSource))) : 0;
  return {
    r: {
      index, product, variant, quantity: qty, available,
      color: variant ? variant.color : null,
      size: variant ? variant.size : null,
      // shape expected by the volumePricing helpers
      priceItem: { price: unitBase, quantity: qty, volume_pricing: volumePricing },
      basePrice: productPrice, variantPrice, weight
    }
  };
}

const stockKey = (r) => (r.variant?.variant_id
  ? `${r.product.id}|id:${lower(r.variant.variant_id)}`
  : `${r.product.id}|${lower(r.variant?.color)}|${lower(r.variant?.size)}`);

// Stock: the same product/variant on several lines counts together.
// Returns the short groups (with the indexes of their lines) and the
// OUT_OF_STOCK error the strict path throws, or null.
function checkStock(resolved) {
  const demand = new Map();
  for (const r of resolved) {
    const key = stockKey(r);
    const d = demand.get(key) || { r, requested: 0, indexes: [] };
    d.requested += r.quantity;
    d.indexes.push(r.index);
    demand.set(key, d);
  }
  const groups = [...demand.values()].filter(d => d.requested > d.r.available);
  if (!groups.length) return { groups, error: null };
  const short = groups.map(({ r, requested }) => ({
    productId: r.product.id, name: r.product.name, ...(r.variant?.variant_id ? { variantId: r.variant.variant_id } : {}),
    color: r.variant ? r.variant.color : null, size: r.variant ? r.variant.size : null,
    requested, available: r.available
  }));
  const s = short[0];
  const label = [s.name, s.color, s.size].filter(Boolean).join(', ');
  const message = s.available > 0
    ? `«${label}» omborda faqat ${s.available} dona qoldi. Savatdagi miqdorni kamaytiring`
    : `«${label}» omborda qolmadi. Uni savatdan olib tashlang`;
  return { groups, error: new PricingError('OUT_OF_STOCK', message, { items: short }) };
}

// Unit prices with volume tiers grouped across every priced line
function priceLines(resolved) {
  const priceItems = resolved.map(r => r.priceItem);
  return resolved.map(r => ({
    index: r.index,
    productId: r.product.id,
    productName: r.product.name,
    price: getEffectivePriceWithTierGrouping(r.priceItem, priceItems),
    basePrice: r.basePrice,
    variantPrice: r.variantPrice,
    quantity: r.quantity,
    // The variant's permanent id (stock, reservation and Payme use it) and
    // its colour/size AT ORDER TIME (for the order history)
    ...(r.variant?.variant_id ? { variantId: r.variant.variant_id } : {}),
    color: r.color,
    size: r.size,
    image: r.variant?.image || r.product.image || null,
    lineTotal: calculateItemTotalWithTierGrouping(r.priceItem, priceItems)
  }));
}

// Delivery fee for a chosen courier. Returns { deliveryFee, shippingPaymentType } or { error }.
function priceDelivery(delivery, shippingRates, totalWeight) {
  const courier = typeof delivery?.courier === 'string' ? delivery.courier.trim() : '';
  if (!courier) return { error: new PricingError('BAD_DELIVERY', 'Yetkazib berish turi tanlanmagan') };
  const fixed = fixedDeliveryPaymentType(courier);
  if (fixed) return { deliveryFee: 0, shippingPaymentType: fixed };
  if (typeof delivery?.state !== 'string' || !delivery.state.trim()) {
    return { error: new PricingError('BAD_DELIVERY', 'Hudud tanlanmagan') };
  }
  const rate = findPickupPointRate(shippingRates, courier, delivery?.state);
  const deliveryFee = calculatePickupPointFee(rate?.first_kg, rate?.additional_kg, totalWeight);
  if (deliveryFee === null) return { error: new PricingError('DELIVERY_RATE_UNAVAILABLE', DELIVERY_RATE_UNAVAILABLE) };
  return { deliveryFee, shippingPaymentType: rate.payment_type || 'prepaid' };
}

// Bonus points: at most 20% of the goods, at most the balance
function priceBonus(subtotal, bonusConfig, bonusBalance, useBonusPoints) {
  const pointValue = positive(num(bonusConfig?.pointValue)) ? num(bonusConfig.pointValue) : 1;
  const maxPoints = Math.floor((subtotal * 0.2) / pointValue);
  const balance = Math.max(0, Math.floor(num(bonusBalance) || 0));
  const available = Math.min(balance, maxPoints);
  const used = useBonusPoints ? available : 0;
  return { balance, pointValue, maxPoints, available, used, discount: used * pointValue };
}

const checkLineCount = (lines) => {
  if (!Array.isArray(lines) || lines.length === 0) throw new PricingError('EMPTY_CART', "Savat bo'sh");
  if (lines.length > MAX_LINES) throw new PricingError('TOO_MANY_LINES', 'Juda ko\'p mahsulot');
};

/**
 * Strict pricing for order creation: the first problem is thrown as a
 * PricingError (line problems in line order, then stock, then delivery).
 *
 * @param {object} p
 * @param {Array<{productId:string,color?:string,size?:string,quantity:number}>} p.lines
 * @param {Array<object>} p.products       live rows from public.products (snake_case)
 * @param {Array<object>} p.shippingRates  rows from public.shipping_rates (snake_case)
 * @param {object|null} p.bonusConfig      app_settings.bonus_config
 * @param {number} p.bonusBalance          buyer's users.bonus_points (0 for guests)
 * @param {boolean} p.useBonusPoints
 * @param {{courier:string, state?:string|null}} p.delivery  courier, and for
 *        "other" couriers the state of the server-verified pickup point
 */
export function priceOrder({ lines, products, shippingRates = [], bonusConfig = null, bonusBalance = 0, useBonusPoints = false, delivery }) {
  checkLineCount(lines);
  const byId = new Map((products || []).map(p => [p.id, p]));
  const resolved = lines.map((line, index) => {
    const { r, error } = resolveLine(line, index, byId);
    if (error) throw error;
    return r;
  });
  const stock = checkStock(resolved);
  if (stock.error) throw stock.error;

  const items = priceLines(resolved);
  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const totalWeight = resolved.reduce((s, r) => s + r.weight * r.quantity, 0);

  const fee = priceDelivery(delivery, shippingRates, totalWeight);
  if (fee.error) throw fee.error;
  const prepaid = fee.shippingPaymentType !== 'postpaid';
  const bonus = priceBonus(subtotal, bonusConfig, bonusBalance, useBonusPoints);

  const total = subtotal - bonus.discount + (prepaid ? fee.deliveryFee : 0);
  return {
    items: items.map(({ lineTotal, index, ...rest }) => rest),
    subtotal, deliveryFee: fee.deliveryFee, shippingPaymentType: fee.shippingPaymentType,
    bonusPointsUsed: bonus.used, bonusDiscount: bonus.discount, total, totalWeight
  };
}

const problemOf = (e) => ({ code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) });
const LINE_STATUS = { BAD_QUANTITY: 'bad_quantity', PRODUCT_UNAVAILABLE: 'unavailable', VARIANT_UNAVAILABLE: 'variant_unavailable' };

/**
 * Cart quote: the same rules as priceOrder, but every problem is reported
 * instead of thrown, so the cart and checkout can show details per line.
 *
 *   lines[i]        status 'ok' | 'out_of_stock' (priced) or 'bad_quantity' |
 *                   'unavailable' | 'variant_unavailable' (not priced; an
 *                   unavailable line carries only index and productId)
 *   subtotal   the goods: the sum of the priced lines
 *   delivery        null when no courier was chosen; otherwise the fee or a problem
 *   bonus           balance, pointValue, maxPoints, available, used, discount
 *                   (final only when valid: computed on the priced lines)
 *   problems        every PricingError priceOrder could throw, as {code, message, details}
 *   total           the amount to pay, ONLY when the order is valid (no
 *                   problems and a priced delivery); null otherwise. For a
 *                   valid order it equals priceOrder(...).total.
 *
 * @param {object} p  as priceOrder; delivery may be null (not chosen yet) and
 *        deliveryError is a PricingError found while resolving the choice
 */
export function quoteCart({ lines, products, shippingRates = [], bonusConfig = null, bonusBalance = 0, useBonusPoints = false, delivery = null, deliveryError = null }) {
  const list = Array.isArray(lines) ? lines : [];
  if (list.length > MAX_LINES) throw new PricingError('TOO_MANY_LINES', 'Juda ko\'p mahsulot');
  const byId = new Map((products || []).map(p => [p.id, p]));
  const problems = [];
  if (list.length === 0) problems.push(problemOf(new PricingError('EMPTY_CART', "Savat bo'sh")));

  const outLines = new Array(list.length);
  const resolved = [];
  list.forEach((line, index) => {
    const { r, error } = resolveLine(line, index, byId);
    if (error) {
      problems.push(problemOf(error));
      const productId = error.details?.productId ?? (typeof line?.productId === 'string' ? line.productId : null);
      outLines[index] = { index, productId, quantity: typeof line?.quantity === 'number' && Number.isFinite(line.quantity) ? line.quantity : null, status: LINE_STATUS[error.code], code: error.code, message: error.message };
    } else {
      resolved.push(r);
    }
  });

  const stock = checkStock(resolved);
  if (stock.error) problems.push(problemOf(stock.error));
  const shortByIndex = new Map();
  for (const g of stock.groups) for (const i of g.indexes) shortByIndex.set(i, g);

  const items = priceLines(resolved);
  for (const it of items) {
    const g = shortByIndex.get(it.index);
    outLines[it.index] = g
      ? { ...it, status: 'out_of_stock', requested: g.requested, available: g.r.available }
      : { ...it, status: 'ok' };
  }
  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const totalWeight = resolved.reduce((s, r) => s + r.weight * r.quantity, 0);

  let deliveryOut = null;
  let fee = null;
  if (deliveryError) {
    problems.push(problemOf(deliveryError));
    deliveryOut = { courier: delivery?.courier ?? null, code: deliveryError.code, message: deliveryError.message };
  } else if (delivery && typeof delivery.courier === 'string' && delivery.courier.trim()) {
    fee = priceDelivery(delivery, shippingRates, totalWeight);
    if (fee.error) {
      problems.push(problemOf(fee.error));
      deliveryOut = { courier: delivery.courier.trim(), code: fee.error.code, message: fee.error.message };
      fee = null;
    } else {
      deliveryOut = { courier: delivery.courier.trim(), fee: fee.deliveryFee, shippingPaymentType: fee.shippingPaymentType };
    }
  }

  const bonus = priceBonus(subtotal, bonusConfig, bonusBalance, useBonusPoints);
  const valid = problems.length === 0 && fee !== null;
  const total = valid
    ? subtotal - bonus.discount + (fee.shippingPaymentType !== 'postpaid' ? fee.deliveryFee : 0)
    : null;
  return { lines: outLines, subtotal, totalWeight, delivery: deliveryOut, bonus, problems, valid, total };
}
