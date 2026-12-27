// The signed-in customer's own profile (server-verified session cookie).
//
//   GET   /api/me  -> 200 { user } | 401
//   PATCH /api/me  { cart?, favorites?, phone?, referredBy? } -> 200 { user } | 400 | 401
//     { cart, expectedCartVersion } -> 409 CART_CONFLICT when the stored cart is
//     no longer user.cart_version (nothing is changed), or is the version of
//     another customer's cart. A cart without a version is refused with 400
//     CART_VERSION_REQUIRED: only pages opened before that release send it.
//     With cartOperationId the save happens at most once per id (guest cart
//     merge, cleanup after payment, ordinary saves): cartOperationApplied is false and the cart
//     stays as it is when that id was already applied.
//     Other fields need the header X-Ailem-Customer (the customer the page
//     shows, src/lib/http/customerOwner.js): 409 CUSTOMER_CHANGED when
//     somebody else is signed in now, 400 CUSTOMER_REQUIRED without it.
//     The app may leave it out.
//
// Customers never read or write `users` from the browser (RLS: admin only,
// secure-users.sql). The identity comes from the session cookie, never from
// the request. Bonus balance, role, totals and referrals are NOT writable here.
import { NextResponse } from 'next/server';
import { withCustomer } from '../../../src/lib/http/auth';
import { wrongCustomer } from '../../../src/lib/http/customerOwner';
import { rateLimit } from '../../../src/lib/rate-limit';
import { jsonError } from '../../../src/lib/http/response';
import { SELF_COLUMNS, cartVersion, referralCount, validatePatch } from '../../../src/lib/selfService';

export const dynamic = 'force-dynamic';

const bad = (code, message, status = 400) => jsonError(code, status, { body: { message } });
const sessionRequired = () => bad('SESSION_REQUIRED', 'Tizimga kiring', 401);

// Per minute, reads and saves apart: by account, because customers of one
// mobile operator can share an address, and a ceiling by address before the
// session is read.
const LIMIT = 60;
const ADDRESS_LIMIT = 600;
const tooMany = () => bad('RATE_LIMITED', "Juda ko'p so'rov", 429);

async function loadSelf(supabase, id) {
  const { data, error } = await supabase.from('users').select(SELF_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return data && { ...data, cart_version: cartVersion(data.id, data.cart), referrals: await referralCount(supabase, data.referral_code) };
}

const readProfile = withCustomer(async (request, { supabase, customer }) => {
  const { success } = rateLimit(request, { bucket: 'me-read', maxRequests: LIMIT, windowMs: 60_000, subject: customer.id });
  if (!success) return tooMany();
  const self = await loadSelf(supabase, customer.id);
  if (!self) return sessionRequired();
  return NextResponse.json({ user: self });
}, { onMissing: sessionRequired });

export async function GET(request) {
  const { success } = rateLimit(request, { bucket: 'me-read-address', maxRequests: ADDRESS_LIMIT, windowMs: 60_000 });
  if (!success) return tooMany();
  try {
    return await readProfile(request);
  } catch (e) {
    console.error('me: GET failed', e);
    return bad('SERVER_ERROR', 'Xatolik yuz berdi', 500);
  }
}

// Compare and save in one database transaction. A save that already went
// through (its response was lost) counts as saved.
// → 'applied' | 'already_applied' (one-time operations only) | 'conflict'
async function saveCartIfUnchanged(supabase, id, expectedVersion, cart, operationId) {
  const { data, error } = await supabase.from('users').select('cart').eq('id', id).maybeSingle();
  if (error) throw error;
  const stored = data?.cart ?? [];
  const change = { p_user_id: id, p_expected: cartVersion(id, stored) === expectedVersion ? stored : null, p_cart: cart };
  const { data: result, error: saveError } = operationId
    ? await supabase.rpc('apply_customer_cart_operation', { ...change, p_operation_id: operationId })
    : await supabase.rpc('update_customer_cart', change);
  if (saveError) throw saveError;
  if (operationId) return result;
  return result === true ? 'applied' : 'conflict';
}

const CART_FIELDS = ['cart', 'expectedCartVersion', 'cartOperationId'];
function refuseWrongCustomer(request, customer, patch) {
  // The cart version already names the customer
  if (!request.headers.has('x-ailem-customer') && Object.keys(patch).every(k => CART_FIELDS.includes(k))) return null;
  const wrong = wrongCustomer(request, customer);
  return wrong && bad(wrong.code, wrong.message, wrong.status);
}

const updateProfile = withCustomer(async (request, { supabase, customer, patch }) => {
  const { success } = rateLimit(request, { bucket: 'me-save', maxRequests: LIMIT, windowMs: 60_000, subject: customer.id });
  if (!success) return tooMany();
  const refused = refuseWrongCustomer(request, customer, patch);
  if (refused) return refused;
  const { referred_by: referralCode, guestFavorites, expectedCartVersion, cartOperationId, ...profileFields } = patch;
  // First, so that a conflict changes nothing else in the request
  let cartOperationApplied;
  if (profileFields.cart) {
    const result = await saveCartIfUnchanged(supabase, customer.id, expectedCartVersion, profileFields.cart, cartOperationId);
    if (result !== 'applied' && result !== 'already_applied') {
      return bad('CART_CONFLICT', "Savat boshqa qurilmada o'zgargan", 409);
    }
    if (cartOperationId) cartOperationApplied = result === 'applied';
    delete profileFields.cart;
  }
  let referralAttached;
  if (referralCode !== undefined) {
    const { data, error } = await supabase.rpc('attach_customer_referral', {
      p_user_id: customer.id,
      p_code: referralCode
    });
    if (error) throw error;
    referralAttached = data === true;
  }
  if (guestFavorites?.length) {
    const { error } = await supabase.rpc('merge_customer_guest_favorites', {
      p_user_id: customer.id,
      p_favorites: guestFavorites
    });
    if (error) throw error;
  }
  if (Object.keys(profileFields).length) {
    const { error } = await supabase.from('users').update(profileFields).eq('id', customer.id);
    if (error) throw error;
  }
  return NextResponse.json({ user: await loadSelf(supabase, customer.id), referralAttached, cartOperationApplied });
}, { onMissing: sessionRequired });

export async function PATCH(request) {
  const { success } = rateLimit(request, { bucket: 'me-save-address', maxRequests: ADDRESS_LIMIT, windowMs: 60_000 });
  if (!success) return tooMany();
  let body;
  try {
    body = await request.json();
  } catch {
    return bad('BAD_REQUEST', "Noto'g'ri so'rov");
  }
  const { patch, error } = validatePatch(body);
  if (error) return bad(error, "Noto'g'ri so'rov");
  try {
    return await updateProfile(request, { patch });
  } catch (e) {
    console.error('me: PATCH failed', e);
    return bad('SERVER_ERROR', 'Xatolik yuz berdi', 500);
  }
}
