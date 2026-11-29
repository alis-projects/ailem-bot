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

// Spreadsheet formula injection in the CSV (import) file: a value that
// starts — also after leading spaces / invisible characters — with = - @
// (or + not followed by a digit), tab or CR is prefixed with ' so a
// spreadsheet that opens the CSV never runs it. Phones (+998…) stay as typed.
// The .xlsx export does not need this: its text cells are never evaluated.
const LEADING_BLANKS = /^[\s\u00a0\u200b-\u200d\u2060\ufeff]*/;
export function safeCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  const rest = s.replace(LEADING_BLANKS, '');
  const dangerous = /^[=\-@\t\r]/.test(s) || /^\+(?!\d)/.test(s) || /^[=\-@]/.test(rest) || /^\+(?!\d)/.test(rest);
  return dangerous ? `'${s}` : s;
}

const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
// calendar date in Tashkent → { y, m, d } (null if not a date)
export function tashkentDay(v) {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(dateParts.formatToParts(d).map(x => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}
const isoDay = (x) => (x ? `${x.y}-${String(x.m).padStart(2, '0')}-${String(x.d).padStart(2, '0')}` : '');

const timeParts = new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// wall-clock date and time in Tashkent → { y, m, d, h, mi } (null if not a date)
export function tashkentDateTime(v) {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(timeParts.formatToParts(d).map(x => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, mi: Number(p.minute) };
}
const isoDateTime = (x) => (x ? `${isoDay(x)} ${String(x.h).padStart(2, '0')}:${String(x.mi).padStart(2, '0')}` : '');

// header → value, in this order. text: kept exactly as stored (names, phones,
// IDs, codes); number: real numbers; date: calendar date in Tashkent.
export const USER_EXPORT_COLUMNS = [
  { key: 'id', label: 'ID', type: 'text', width: 38 },
  { key: 'name', label: 'Ism', type: 'text', width: 28 },
  { key: 'username', label: 'Foydalanuvchi nomi', type: 'text', width: 20 },
  { key: 'telegramId', label: 'Telegram ID', type: 'text', width: 16 },
  { key: 'phone', label: 'Telefon (profil)', type: 'text', width: 20 },
  { key: 'orderPhones', label: 'Telefon (buyurtmalardan)', type: 'text', width: 30 },
  { key: 'role', label: 'Rol', type: 'text', width: 10 },
  { key: 'bonusPoints', label: 'Bonus ballari', type: 'number', width: 14 },
  { key: 'referralCode', label: 'Taklif kodi', type: 'text', width: 14 },
  { key: 'referredBy', label: 'Kim taklif qilgan', type: 'text', width: 16 },
  { key: 'referrals', label: 'Takliflar soni', type: 'number', width: 14 },
  { key: 'ordersCount', label: 'Buyurtmalar soni', type: 'number', width: 16 },
  { key: 'createdAt', label: "Qo'shilgan sana (Toshkent)", type: 'date', width: 16 }
];

const text = (v) => (v === null || v === undefined ? '' : String(v));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export function userExportRows(users, byUser) {
  return (Array.isArray(users) ? users : []).map(u => {
    const o = byUser.get(String(u.id));
    return {
      id: text(u.id),
      name: text(u.name),
      username: text(u.username),
      telegramId: text(u.telegramId ?? u.telegram_id),
      phone: text(u.phone),
      orderPhones: o ? [...o.phones].join(', ') : '',
      role: (u.role || 'customer') === 'cashier' ? 'Kassir' : 'Mijoz',
      bonusPoints: num(u.bonusPoints ?? u.bonus_points ?? 0),
      referralCode: text(u.referralCode ?? u.referral_code),
      referredBy: text(u.referredBy ?? u.referred_by),
      referrals: num(u.referrals ?? 0),
      ordersCount: o?.count || 0,
      createdAt: tashkentDay(u.createdAt ?? u.created_at)
    };
  });
}

// .xlsx input: columns + rows as arrays in column order
export function usersSheet(rows) {
  return {
    sheetName: 'Foydalanuvchilar',
    columns: USER_EXPORT_COLUMNS.map(({ label, type, width }) => ({ label, type, width })),
    rows: (rows || []).map(r => USER_EXPORT_COLUMNS.map(c => r[c.key]))
  };
}

// CSV for import into other systems (RFC 4180, comma, CRLF, UTF-8): values
// as stored — no trimming, line breaks kept inside quotes; dates YYYY-MM-DD;
// numbers plain. Only a formula-looking text value gets the ' prefix.
function csvField(v, type) {
  if (type === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = type === 'date' ? isoDay(v) : type === 'datetime' ? isoDateTime(v) : safeCell(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// columns: [{ key, label, type }]; rows: objects keyed by column key
export function tableToCSV(columns, rows) {
  const header = columns.map(c => csvField(c.label, 'text')).join(',');
  const body = (rows || []).map(r => columns.map(c => csvField(r[c.key], c.type)).join(','));
  return [header, ...body].join('\r\n') + '\r\n';
}

export function usersToCSV(rows) {
  return tableToCSV(USER_EXPORT_COLUMNS, rows);
}
