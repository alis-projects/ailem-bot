// «Foydalanuvchilar» counters and CSV rows (Foydalanuvchilar audit
// 2026-11-28, item 13). Counted from the orders actually linked to a
// customer (orders.user_id), not from users.total_orders (fulfilled orders
// only, and not kept in sync for older orders).

import { SHOP_TIME_ZONE } from './orderFilters';

const orderUserId = (o) => String(o?.userId ?? o?.user_id ?? '');

// userId → { count, phones: Set }
export function ordersByUser(orders) {
  const map = new Map();
  for (const o of Array.isArray(orders) ? orders : []) {
    const uid = orderUserId(o);
    if (!uid) continue;
    if (!map.has(uid)) map.set(uid, { count: 0, phones: new Set() });
    const e = map.get(uid);
    e.count += 1;
    const d = o?.deliveryInfo || o?.delivery_info || {};
    [o?.userPhone, o?.user_phone, d.phone, d.phoneNumber].filter(Boolean).forEach(p => e.phones.add(String(p)));
  }
  return map;
}

// «Buyurtmali»: customers in the list with at least one linked order
export function customersWithOrders(users, byUser) {
  return (Array.isArray(users) ? users : []).filter(u => (byUser.get(String(u.id))?.count || 0) > 0).length;
}

// «Bugun faol»: nothing records customer activity (logins / visits are not
// stored), so there is no confirmed number to show.
export const ACTIVE_TODAY_UNKNOWN = "ma'lumot yo'q";

// Spreadsheet formula injection: a value that starts — also after leading
// spaces / invisible characters — with = - @ (or + not followed by a
// digit), tab or CR is prefixed with ' so it is never run as a formula.
// Used only as a fallback for values too long for a text cell (textCell).
const LEADING_BLANKS = /^[\s\u00a0\u200b-\u200d\u2060\ufeff]*/;
export function safeCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  const rest = s.replace(LEADING_BLANKS, '');
  const dangerous = /^[=\-@\t\r]/.test(s) || /^\+(?!\d)/.test(s) || /^[=\-@]/.test(rest) || /^\+(?!\d)/.test(rest);
  return dangerous ? `'${s}` : s;
}

// Client-filled text (names, usernames, phones, codes) goes into the CSV as an
// Excel text cell ="..." : the sheet shows exactly the original string —
// spaces, a leading +, leading zeros — as text, and nothing in it is ever
// evaluated (=1+1, +cmd, @x stay literal text). Only line breaks become a
// space (one CSV row per customer). A formula string literal holds at most 255
// characters, so longer values are joined from parts with &.
const TEXT_PART = 255;
const FORMULA_MAX = 8000;
export function textCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value).replace(/\r\n|\r|\n/g, ' ');
  if (s === '') return '';
  const parts = [];
  let cur = '';
  for (const ch of s) { // by code point: never split an emoji / surrogate pair
    if (cur.length + ch.length > TEXT_PART) { parts.push(cur); cur = ''; }
    cur += ch;
  }
  parts.push(cur);
  const formula = '=' + parts.map(p => `"${p.replace(/"/g, '""')}"`).join('&');
  return { text: s, formula: formula.length <= FORMULA_MAX ? formula : null };
}

// one CSV field (delimiter ;) — values are kept as they are, no trimming
function csvField(v) {
  if (v && typeof v === 'object' && 'text' in v) {
    const f = v.formula ?? safeCell(v.text); // too long for a formula: ' prefix
    return `"${f.replace(/"/g, '""')}"`;
  }
  if (v === null || v === undefined || v === '') return '""';
  if (typeof v === 'number') return String(v);
  return `"${String(v).replace(/\r\n|\r|\n/g, ' ').replace(/"/g, '""')}"`;
}

export function usersToCSV(rows) {
  const header = USER_CSV_COLUMNS.map(c => csvField(c.label)).join(';');
  const body = (rows || []).map(r => USER_CSV_COLUMNS.map(c => csvField(r[c.key])).join(';'));
  return [header, ...body].join('\r\n');
}

const dateFmt = new Intl.DateTimeFormat('ru-RU', { timeZone: SHOP_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' });
const tashkentDate = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : dateFmt.format(d); };

// header → value, in this order
export const USER_CSV_COLUMNS = [
  { key: 'id', label: 'ID' },
  { key: 'name', label: 'Ism' },
  { key: 'username', label: 'Foydalanuvchi nomi' },
  { key: 'telegramId', label: 'Telegram ID' },
  { key: 'phone', label: 'Telefon (profil)' },
  { key: 'orderPhones', label: 'Telefon (buyurtmalardan)' },
  { key: 'role', label: 'Rol' },
  { key: 'bonusPoints', label: 'Bonus ballari' },
  { key: 'referralCode', label: 'Taklif kodi' },
  { key: 'referredBy', label: 'Kim taklif qilgan' },
  { key: 'referrals', label: 'Takliflar soni' },
  { key: 'ordersCount', label: 'Buyurtmalar soni' },
  { key: 'createdAt', label: "Qo'shilgan sana (Toshkent)" }
];

export function userCsvRows(users, byUser) {
  return (Array.isArray(users) ? users : []).map(u => {
    const o = byUser.get(String(u.id));
    return {
      id: textCell(u.id),
      name: textCell(u.name),
      username: textCell(u.username),
      telegramId: textCell(u.telegramId ?? u.telegram_id),
      phone: textCell(u.phone),
      orderPhones: textCell(o ? [...o.phones].join(', ') : ''),
      role: (u.role || 'customer') === 'cashier' ? 'Kassir' : 'Mijoz',
      bonusPoints: Number(u.bonusPoints ?? u.bonus_points ?? 0) || 0,
      referralCode: textCell(u.referralCode ?? u.referral_code),
      referredBy: textCell(u.referredBy ?? u.referred_by),
      referrals: Number(u.referrals) || 0,
      ordersCount: o?.count || 0,
      createdAt: tashkentDate(u.createdAt ?? u.created_at)
    };
  });
}
