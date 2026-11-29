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
    [o?.userPhone, o?.user_phone, d.phone, d.phoneNumber].filter(Boolean).forEach(p => e.phones.add(String(p).trim()));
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

// Spreadsheet formula injection: a cell that starts with = - @ (or + not
// followed by a digit, so phone numbers stay as they are), tab or CR is
// prefixed with ' and shown as text.
export function safeCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /^[=\-@\t\r]/.test(s) || /^\+(?!\d)/.test(s) ? `'${s}` : s;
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
      id: u.id,
      name: safeCell(u.name),
      username: safeCell(u.username),
      telegramId: u.telegramId ?? u.telegram_id ?? '',
      phone: safeCell(u.phone),
      orderPhones: safeCell(o ? [...o.phones].join(', ') : ''),
      role: (u.role || 'customer') === 'cashier' ? 'Kassir' : 'Mijoz',
      bonusPoints: Number(u.bonusPoints ?? u.bonus_points ?? 0) || 0,
      referralCode: safeCell(u.referralCode ?? u.referral_code),
      referredBy: safeCell(u.referredBy ?? u.referred_by),
      referrals: Number(u.referrals) || 0,
      ordersCount: o?.count || 0,
      createdAt: tashkentDate(u.createdAt ?? u.created_at)
    };
  });
}
