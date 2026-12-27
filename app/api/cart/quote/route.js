// Cart and checkout amounts from the server (refactor plan stage 4, PR A).
//
// READ-ONLY: prices the buyer's cart by the same rules and from the same live
// data as POST /api/orders (src/lib/orderPricing.js + src/lib/orderRequest.js)
// and changes nothing in the database. Unlike /api/orders it does not run
// expire_unpaid_orders(); the bonus balance includes, by calculation only,
// the points that function would return (readBonusBalance -> read-only SQL
// function cart_bonus_balance, one snapshot; migration add-cart-bonus-balance.sql
// must be applied before this route is deployed).
//
//   POST { account?, items, delivery?, useBonusPoints? }
//     -> 200 { quote: { account, lines, subtotal, delivery, bonus, problems, valid, total } }
//
//   account   'user' needs the session cookie (else 401 SESSION_REQUIRED),
//             'guest' ignores it, omitted: the session's user when there is one.
//             A priced user must be the one in the header X-Ailem-Customer
//             (src/lib/http/customerOwner.js: 409 CUSTOMER_CHANGED)
//   lines     per cart line: status 'ok' | 'out_of_stock' (with the summed
//             requested quantity and the available stock) | 'bad_quantity' |
//             'unavailable' | 'variant_unavailable'
//   subtotal  the goods (priced lines)
//   delivery  null until a courier is chosen; contact and address are not
//             needed here (POST /api/orders checks them)
//   total     the amount to pay, only for a valid order; otherwise null and
//             `problems` says why. For a valid order it equals the total
//             POST /api/orders computes; creation still re-prices and checks
//             expectedTotal.
//   valid     means PRICEABLE: name, phone, Yandex district and BTS address are
//             checked only by POST /api/orders create (400 BAD_DELIVERY)
//   bonus     used/discount are final only when valid. The balance and the
//             held reservations come from one database snapshot and the 24 h
//             cutoff uses the database clock, like expire_unpaid_orders();
//             create re-prices anyway, so expectedTotal catches any change.
import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { wrongCustomer } from '../../../../src/lib/http/customerOwner';
import { rateLimit } from '../../../../src/lib/rate-limit';
import { quoteCart, PricingError } from '../../../../src/lib/orderPricing';
import { loadPricingData, parseLines, readBonusBalance, resolveDelivery } from '../../../../src/lib/orderRequest';
import { getSessionUser } from '../../../../src/lib/customerSession';

export const dynamic = 'force-dynamic';

// Per minute, apart from every other route: the cart re-quotes on every change.
// A signed-in customer is counted by account, everybody else by address (see
// app/api/orders). ADDRESS_LIMIT is checked first, before any work.
const ADDRESS_LIMIT = 1200;
const LIMIT = 120;

const bad = (code, message, status = 400) => NextResponse.json({ error: code, message }, { status });
const tooMany = () => bad('RATE_LIMITED', "Juda ko'p so'rov. Birozdan keyin urinib ko'ring", 429);

export async function POST(request) {
  const address = rateLimit(request, { bucket: 'cart-quote-address', maxRequests: ADDRESS_LIMIT, windowMs: 60_000 });
  if (!address.success) return tooMany();

  let body;
  try {
    body = await request.json();
  } catch {
    return bad('BAD_REQUEST', "Noto'g'ri so'rov");
  }
  const account = body?.account;
  if (account !== undefined && account !== 'user' && account !== 'guest') return bad('BAD_REQUEST', "Noto'g'ri so'rov");

  let supabase;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error('cart/quote: server client unavailable', e);
    return bad('SERVER_NOT_CONFIGURED', 'Server sozlanmagan', 500);
  }

  try {
    const user = account === 'guest' ? null : await getSessionUser(request, supabase);
    const { success } = rateLimit(request, { bucket: 'cart-quote', maxRequests: LIMIT, windowMs: 60_000, subject: user?.id });
    if (!success) return tooMany();
    if (account === 'user' && !user) return bad('SESSION_REQUIRED', 'Sessiya muddati tugagan. Iltimos, Telegram orqali qayta kiring', 401);

    // the balance is private: only for the customer the page shows
    const wrong = user && wrongCustomer(request, user);
    if (wrong) return bad(wrong.code, wrong.message, wrong.status);

    const lines = parseLines(body?.items, { allowEmpty: true });

    let delivery = null;
    let deliveryError = null;
    let courierForRates = null;
    if (body?.delivery && typeof body.delivery.courier === 'string' && body.delivery.courier.trim()) {
      try {
        const resolved = await resolveDelivery(supabase, body.delivery, { requireContact: false });
        delivery = resolved.pricing;
        if (resolved.info.type === 'pickup') courierForRates = resolved.pricing.courier;
      } catch (e) {
        if (!(e instanceof PricingError)) throw e;
        delivery = { courier: body.delivery.courier.trim() };
        deliveryError = e;
      }
    }

    const [data, bonusBalance] = await Promise.all([
      loadPricingData(supabase, lines, courierForRates),
      readBonusBalance(supabase, user)
    ]);
    const q = quoteCart({
      lines,
      products: data.products,
      shippingRates: data.shippingRates,
      bonusConfig: data.bonusConfig,
      // Guests never get a bonus discount; a user only spends their own balance
      bonusBalance,
      useBonusPoints: user ? body?.useBonusPoints === true : false,
      delivery,
      deliveryError
    });
    return NextResponse.json({
      quote: {
        account: user ? 'user' : 'guest',
        lines: q.lines, subtotal: q.subtotal, delivery: q.delivery, bonus: q.bonus,
        problems: q.problems, valid: q.valid, total: q.total
      }
    });
  } catch (e) {
    if (e instanceof PricingError) return bad(e.code, e.message);
    console.error('cart/quote: pricing failed', e);
    return bad('SERVER_ERROR', "Savatni hisoblab bo'lmadi", 500);
  }
}
