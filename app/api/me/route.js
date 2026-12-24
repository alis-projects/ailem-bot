// The signed-in customer's own profile (server-verified session cookie).
//
//   GET   /api/me  -> 200 { user } | 401
//   PATCH /api/me  { cart?, favorites?, phone?, referredBy? } -> 200 { user } | 400 | 401
//     { cart, expectedCartVersion } -> 409 CART_CONFLICT when the stored cart is
//     no longer user.cart_version (nothing is changed). The app always sends it;
//     the website saves without it, as before.
//
// Customers never read or write `users` from the browser (RLS: admin only,
// secure-users.sql). The identity comes from the session cookie, never from
// the request. Bonus balance, role, totals and referrals are NOT writable here.
import { NextResponse } from 'next/server';
import { withCustomer } from '../../../src/lib/http/auth';
import { rateLimit } from '../../../src/lib/rate-limit';
import { jsonError } from '../../../src/lib/http/response';
import { SELF_COLUMNS, cartVersion, referralCount, validatePatch } from '../../../src/lib/selfService';

export const dynamic = 'force-dynamic';

const bad = (code, message, status = 400) => jsonError(code, status, { body: { message } });
const sessionRequired = () => bad('SESSION_REQUIRED', 'Tizimga kiring', 401);

async function loadSelf(supabase, id) {
  const { data, error } = await supabase.from('users').select(SELF_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return data && { ...data, cart_version: cartVersion(data.cart), referrals: await referralCount(supabase, data.referral_code) };
}

const readProfile = withCustomer(async (_request, { supabase, customer }) => {
  const self = await loadSelf(supabase, customer.id);
  if (!self) return sessionRequired();
  return NextResponse.json({ user: self });
}, { onMissing: sessionRequired });

export async function GET(request) {
  const { success } = rateLimit(request, { maxRequests: 60, windowMs: 60_000 });
  if (!success) return bad('RATE_LIMITED', "Juda ko'p so'rov", 429);
  try {
    return await readProfile(request);
  } catch (e) {
    console.error('me: GET failed', e);
    return bad('SERVER_ERROR', 'Xatolik yuz berdi', 500);
  }
}

// Compare and save in one database transaction. A save that already went
// through (its response was lost) counts as saved.
async function saveCartIfUnchanged(supabase, id, expectedVersion, cart) {
  const { data, error } = await supabase.from('users').select('cart').eq('id', id).maybeSingle();
  if (error) throw error;
  const stored = data?.cart ?? [];
  const { data: saved, error: saveError } = await supabase.rpc('update_customer_cart', {
    p_user_id: id,
    p_expected: cartVersion(stored) === expectedVersion ? stored : null,
    p_cart: cart
  });
  if (saveError) throw saveError;
  return saved === true;
}

const updateProfile = withCustomer(async (_request, { supabase, customer, patch }) => {
  const { referred_by: referralCode, guestFavorites, expectedCartVersion, ...profileFields } = patch;
  // First, so that a conflict changes nothing else in the request
  if (expectedCartVersion !== undefined) {
    if (!await saveCartIfUnchanged(supabase, customer.id, expectedCartVersion, profileFields.cart)) {
      return bad('CART_CONFLICT', "Savat boshqa qurilmada o'zgargan", 409);
    }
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
  return NextResponse.json({ user: await loadSelf(supabase, customer.id), referralAttached });
}, { onMissing: sessionRequired });

export async function PATCH(request) {
  const { success } = rateLimit(request, { maxRequests: 60, windowMs: 60_000 });
  if (!success) return bad('RATE_LIMITED', "Juda ko'p so'rov", 429);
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
