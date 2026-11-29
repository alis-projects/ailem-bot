// Search in «Foydalanuvchilar» (Foydalanuvchilar audit 2026-11-28, item 7).
// A customer is found by name / username, phone (with or without spaces,
// «+», dashes, brackets, with or without 998 — the profile phone and the
// phones of the customer's orders, since most profiles have no phone),
// Telegram ID and referral code. Extra spaces and apostrophe variants in
// names do not matter.
import { digitsOf, localDigits, normText, PHONE_QUERY } from './orderFilters';

const compact = (v) => normText(v).replace(/\s+/g, '');

export function userSearchFields(user, orderPhones = []) {
  return {
    names: [user?.name, user?.username, user?.firstName, user?.lastName].filter(Boolean).map(normText),
    phones: [user?.phone, ...orderPhones].filter(Boolean).map(digitsOf).filter(Boolean),
    telegramId: digitsOf(user?.telegramId ?? user?.telegram_id),
    codes: [user?.referralCode, user?.referral_code].filter(Boolean).map(compact)
  };
}

export function userMatchesSearch(user, query, orderPhones = []) {
  const q = normText(query).replace(/^@/, '');
  if (!q) return true;
  const f = userSearchFields(user, orderPhones);
  const qc = q.replace(/\s+/g, '');

  // the referral code, written with or without spaces
  if (f.codes.some(c => c.includes(qc))) return true;

  // digits only (phone or Telegram ID): at least 3 digits
  if (PHONE_QUERY.test(q)) {
    const qd = digitsOf(q);
    if (qd.length < 3) return false;
    if (f.telegramId && f.telegramId.includes(qd)) return true;
    const ql = localDigits(qd);
    return f.phones.some(p => p.includes(qd) || localDigits(p).includes(ql));
  }

  // text: every word must be in a name / username (or the code)
  const haystack = [...f.names, ...f.codes];
  return q.split(' ').every(w => haystack.some(h => h.includes(w)));
}

// userId → phones written in that customer's orders
export function orderPhonesByUser(orders) {
  const map = new Map();
  for (const o of Array.isArray(orders) ? orders : []) {
    const uid = String(o?.userId ?? o?.user_id ?? '');
    if (!uid) continue;
    const d = o?.deliveryInfo || o?.delivery_info || {};
    const phones = [o?.userPhone, o?.user_phone, d.phone, d.phoneNumber].filter(Boolean);
    if (!phones.length) continue;
    if (!map.has(uid)) map.set(uid, new Set());
    phones.forEach(p => map.get(uid).add(p));
  }
  return map;
}
