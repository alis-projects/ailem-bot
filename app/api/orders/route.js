// Customer order creation with server-side pricing (audit 2026-11-25, finding 2).
//
// The browser sends only WHAT it wants (product/variant ids, quantities, the
// chosen delivery option, whether to use bonus points) and the total it showed
// the buyer. The server reads live catalog, shipping rates, bonus settings
// and the buyer's bonus balance with the service role, prices the order with
// src/lib/orderPricing.js and stores those amounts. payme_create_transaction
// later checks Payme's amount against this stored total.
//
//   POST { mode: 'quote',  account, ...request }  -> 200 { quote }
//   POST { mode: 'create', account, ...request, expectedTotal }
//        -> 201 { order }   when expectedTotal equals the server total
//        -> 409 { error: 'TOTAL_MISMATCH', quote }  otherwise (nothing stored)
//        Idempotency-Key (UUIDv4) allows a retry to recover the same order
//        with 200, or gets CHECKOUT_ATTEMPT_CONFLICT if its inputs changed.
//   quote/create -> 409 { error: 'OUT_OF_STOCK', message, details: { items } }
//        when a quantity exceeds live stock (nothing stored)
//   GET  -> { ok, serviceRole, sessionSecret }  configuration health (no values)
//
// WHO is buying never comes from the request body. account: 'user' requires
// the server-verified session cookie (src/lib/customerSession.js, issued by
// /api/auth/telegram/callback): the order and the bonus balance belong to that
// session's user, or the request is refused with 401 SESSION_REQUIRED. The
// header X-Ailem-Customer says whom the page shows (src/lib/http/customerOwner.js):
// 409 CUSTOMER_CHANGED when somebody else is signed in now, nothing stored.
// account: 'guest' places an order with a server-generated guest id, no
// account link and no bonus discount.
//
// Limits, per minute. quote and create are counted apart, and apart from every
// other route. A signed-in customer is counted by account, because customers
// of one mobile operator can share an address; everybody else by address.
// ADDRESS_LIMIT is checked first, before any work, against floods. Retrying a
// create that got 429 is safe with the same Idempotency-Key.
import { NextResponse } from 'next/server';
import { randomInt, randomUUID } from 'crypto';
import { newStatusToken } from '../../../src/lib/orderStatusToken';
import { attemptedOrderStatusToken, checkoutAttempt, CHECKOUT_ATTEMPT_KEY_RE } from '../../../src/lib/orderAttempt';
import { getAdminDb } from '../../../src/lib/http/auth';
import { wrongCustomer } from '../../../src/lib/http/customerOwner';
import { jsonError } from '../../../src/lib/http/response';
import { rateLimit } from '../../../src/lib/rate-limit';
import { priceOrder, PricingError } from '../../../src/lib/orderPricing';
import { loadPricingData, parseLines, readBonusBalance, resolveDelivery } from '../../../src/lib/orderRequest';
import { getSessionSecret, getSessionUser } from '../../../src/lib/customerSession';

export const dynamic = 'force-dynamic';

const ADDRESS_LIMIT = 600;
const LIMITS = { quote: 60, create: 30 };

const STATUS_BY_CODE = { SESSION_REQUIRED: 401, CUSTOMER_CHANGED: 409, OUT_OF_STOCK: 409, DELIVERY_RATE_UNAVAILABLE: 409 };

const bad = (code, message, status = 400, { details, ...extra } = {}) =>
  jsonError(code, status, { details, body: { message, ...extra } });

const tooMany = () => bad('RATE_LIMITED', "Juda ko'p so'rov. Birozdan keyin urinib ko'ring", 429);

// Identity from the verified session only; ids in the body are ignored.
const readBuyer = (request, supabase, account) =>
  account === 'user' ? getSessionUser(request, supabase) : null;

function checkBuyer(request, account, user) {
  if (account !== 'user' && account !== 'guest') throw new PricingError('BAD_REQUEST', "Noto'g'ri so'rov");
  if (account === 'user' && !user) {
    throw new PricingError('SESSION_REQUIRED', 'Sessiya muddati tugagan. Iltimos, Telegram orqali qayta kiring');
  }
  const wrong = user && wrongCustomer(request, user);
  if (wrong) throw new PricingError(wrong.code, wrong.message);
  return user;
}

const loadBuyer = async (request, supabase, account) =>
  checkBuyer(request, account, await readBuyer(request, supabase, account));

async function loadAndPrice(supabase, body, user) {
  const lines = parseLines(body?.items);
  const delivery = await resolveDelivery(supabase, body?.delivery);
  const data = await loadPricingData(supabase, lines, delivery.info.type === 'pickup' ? delivery.pricing.courier : null);

  const useBonusPoints = Boolean(user) && body.useBonusPoints === true;
  const bonusBalance = useBonusPoints && body.mode === 'quote'
    ? await readBonusBalance(supabase, user)
    : user?.bonus_points || 0;
  const quote = priceOrder({
    lines,
    products: data.products,
    shippingRates: data.shippingRates,
    bonusConfig: data.bonusConfig,
    // Guests never get a bonus discount; a user only spends their own balance
    bonusBalance,
    useBonusPoints,
    delivery: delivery.pricing
  });
  return { delivery, quote };
}

const publicQuote = (q) => ({
  items: q.items, subtotal: q.subtotal, deliveryFee: q.deliveryFee, shippingPaymentType: q.shippingPaymentType,
  bonusPointsUsed: q.bonusPointsUsed, bonusDiscount: q.bonusDiscount, total: q.total
});

const attemptConflict = () =>
  bad('CHECKOUT_ATTEMPT_CONFLICT', "Bu urinishdagi buyurtma o'zgargan. Savatga qaytib, qayta rasmiylashtiring", 409);

async function replayOrder(supabase, attempt, secret) {
  if (!attempt) return null;
  const { data, error } = await supabase.from('orders')
    .select('id, order_number, payme_order_id, status, status_token_hash, checkout_request_hash, items, subtotal, delivery_fee, shipping_payment_type, bonus_points_used, bonus_discount, total')
    .eq('checkout_attempt_key_hash', attempt.keyHash).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (data.checkout_request_hash !== attempt.requestHash) return attemptConflict();

  const proof = attemptedOrderStatusToken(secret, attempt, data.id);
  return NextResponse.json({ order: {
    orderNumber: data.order_number,
    paymeOrderId: data.payme_order_id,
    status: data.status,
    statusToken: proof.hash === data.status_token_hash ? proof.token : null,
    items: data.items,
    subtotal: data.subtotal,
    deliveryFee: data.delivery_fee,
    shippingPaymentType: data.shipping_payment_type,
    bonusPointsUsed: data.bonus_points_used,
    bonusDiscount: data.bonus_discount,
    total: data.total
  } });
}

async function quoteOrCreate(request, supabase, body, attemptKey, secret) {
  let user = await readBuyer(request, supabase, body.account);
  const { success } = rateLimit(request, {
    bucket: `order-${body.mode}`, maxRequests: LIMITS[body.mode], windowMs: 60_000, subject: user?.id
  });
  if (!success) return tooMany();
  checkBuyer(request, body.account, user);

  const attempt = attemptKey ? checkoutAttempt(attemptKey, user?.id, body) : null;
  // Retry the committed result before re-pricing or releasing reserves.
  const existing = await replayOrder(supabase, attempt, secret);
  if (existing) return existing;

  // Only a real order needs the funds released. Quotes use a read-only
  // snapshot of the balance and any reservations that would expire.
  if (body.mode === 'create') {
    try {
      const { error } = await supabase.rpc('expire_unpaid_orders');
      if (error) throw error;
    } catch (e) {
      console.error('orders: expire_unpaid_orders failed', e);
    }
    // the bonus balance may have changed
    user = await loadBuyer(request, supabase, body.account);
  }

  let priced;
  try {
    priced = await loadAndPrice(supabase, body, user);
  } catch (e) {
    const replay = await replayOrder(supabase, attempt, secret);
    if (replay) return replay;
    throw e;
  }

  const { delivery, quote } = priced;
  if (body.mode === 'quote') return NextResponse.json({ quote: { ...publicQuote(quote), account: body.account } });

  // A concurrent successful creation can have changed the bonus balance
  // between the first lookup and pricing. Return its original total instead.
  const expected = Number(body.expectedTotal);
  if (!Number.isFinite(expected) || Math.round(expected * 100) !== Math.round(quote.total * 100)) {
    return await replayOrder(supabase, attempt, secret) ??
      bad('TOTAL_MISMATCH', "Buyurtma summasi o'zgardi. Yangi summani tekshiring", 409, { quote: publicQuote(quote) });
  }

  const id = randomUUID();
  const now = Date.now();
  const orderNumber = `ORD-${now}-${randomInt(1000)}`;
  const paymeOrderId = `${now}${String(randomInt(1000)).padStart(3, '0')}`;
  const statusToken = attempt ? attemptedOrderStatusToken(secret, attempt, id) : newStatusToken();
  const row = {
    id,
    order_number: orderNumber,
    user_id: user ? user.id : `guest-${randomUUID()}`,
    user_telegram_id: user?.telegram_id ? String(user.telegram_id) : null,
    user_name: user?.name || delivery.info.fullName,
    user_phone: user?.phone || delivery.info.phone,
    items: quote.items,
    delivery_info: { ...delivery.info, payme_order_id: paymeOrderId },
    courier: { name: delivery.info.courier, duration: delivery.info.type === 'home_delivery' ? 'Home Delivery' : 'Pickup' },
    subtotal: quote.subtotal,
    bonus_discount: quote.bonusDiscount,
    bonus_points_used: quote.bonusPointsUsed,
    delivery_fee: quote.deliveryFee,
    total: quote.total,
    shipping_payment_type: quote.shippingPaymentType,
    payme_order_id: paymeOrderId,
    payment_method: 'payme',
    status: 'pending',
    date: new Date(now).toISOString().split('T')[0],
    status_token_hash: statusToken.hash,
    ...(attempt && {
      checkout_attempt_key_hash: attempt.keyHash,
      checkout_request_hash: attempt.requestHash
    })
  };

  // For keyed requests the RPC locks the attempt before it calls the same
  // transactional order insert and bonus reservation as the legacy path.
  const rpc = attempt ? 'create_customer_order_once' : 'create_customer_order';
  const { data: created, error } = await supabase.rpc(rpc, { p_order: row });
  if (error?.code === '23503' && error.message === 'order_customer_missing') {
    return bad('SESSION_REQUIRED', 'Sessiya tugadi. Qayta kiring', 401);
  }
  if (!error && created?.result === 'attempt_conflict') return attemptConflict();
  if (!error && created?.result === 'replay') {
    const replay = await replayOrder(supabase, attempt, secret);
    if (replay) return replay;
  }
  if (error || !created || !['created', 'insufficient_bonus'].includes(created.result)) {
    console.error('orders: insert failed', error || created?.result);
    return bad('SERVER_ERROR', "Buyurtmani saqlab bo'lmadi", 500);
  }
  if (created.result === 'insufficient_bonus') {
    const fresh = await loadAndPrice(supabase, body, await loadBuyer(request, supabase, body.account));
    return await replayOrder(supabase, attempt, secret) ??
      bad('TOTAL_MISMATCH', "Bonus balansi o'zgardi. Yangi summani tekshiring", 409, { quote: publicQuote(fresh.quote) });
  }
  return NextResponse.json({ order: { orderNumber, paymeOrderId, status: row.status, statusToken: statusToken.token, ...publicQuote(quote) } }, { status: 201 });
}

export async function POST(request) {
  const { success } = rateLimit(request, { bucket: 'orders-address', maxRequests: ADDRESS_LIMIT, windowMs: 60_000 });
  if (!success) return tooMany();

  let body;
  try {
    body = await request.json();
  } catch {
    return bad('BAD_REQUEST', "Noto'g'ri so'rov");
  }
  const mode = body?.mode;
  if (mode !== 'quote' && mode !== 'create') return bad('BAD_REQUEST', "Noto'g'ri so'rov");

  const attemptKey = mode === 'create' ? request.headers.get('Idempotency-Key') : null;
  if (attemptKey !== null && !CHECKOUT_ATTEMPT_KEY_RE.test(attemptKey)) {
    return bad('BAD_REQUEST', "Noto'g'ri so'rov");
  }

  let supabase;
  const secret = attemptKey ? getSessionSecret() : null;
  try {
    if (attemptKey && !secret) throw new Error('Customer session secret is missing');
    supabase = getAdminDb();
  } catch (e) {
    console.error('orders: server client unavailable', e);
    return bad('SERVER_NOT_CONFIGURED', 'Server sozlanmagan', 500);
  }

  try {
    return await quoteOrCreate(request, supabase, body, attemptKey, secret);
  } catch (e) {
    if (e instanceof PricingError) return bad(e.code, e.message, STATUS_BY_CODE[e.code] || 400, { details: e.details || undefined });
    console.error('orders: checkout failed', e);
    return bad('SERVER_ERROR', "Buyurtmani hisoblab bo'lmadi", 500);
  }
}

// Configuration health for the release runbook: reports only whether the
// required server settings are present, never their values.
export async function GET() {
  let serviceRole = false;
  try {
    getAdminDb();
    serviceRole = true;
  } catch {
    serviceRole = false;
  }
  const sessionSecret = getSessionSecret() !== null;
  return NextResponse.json({ ok: serviceRole && sessionSecret, serviceRole, sessionSecret }, { status: serviceRole && sessionSecret ? 200 : 503 });
}
