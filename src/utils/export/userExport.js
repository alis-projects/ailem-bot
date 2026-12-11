import { tashkentDay } from './table';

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
