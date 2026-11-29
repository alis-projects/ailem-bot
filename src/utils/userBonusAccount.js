// Customer card in «Foydalanuvchilar»: bonus balance, debt, bonus history and
// orders (Foydalanuvchilar audit 2026-11-28, item 6). Read-only: shows what
// bonus_history / bonus_debts recorded; accrual and repayment rules live in
// the database functions and are not changed here.

import { SHOP_TIME_ZONE } from './orderFilters';

// effect on the balance: +1 credit, -1 debit, 0 no change (debt bookkeeping)
// — the same signs as admin_bonus_reconciliation()
export const BONUS_KINDS = {
  opening_balance:      { sign: 1,  label: "Boshlang'ich qoldiq (tarix boshlanishi)" },
  earned:               { sign: 1,  label: 'Xarid uchun bonus' },
  commission:           { sign: 1,  label: 'Taklif uchun komissiya' },
  refund_returned:      { sign: 1,  label: 'Qaytarishda ishlatilgan bonus qaytarildi' },
  reservation_released: { sign: 1,  label: 'Band qilingan bonus qaytarildi (buyurtma bekor)' },
  admin_credit:         { sign: 1,  label: "Admin qo'shdi" },
  bonus_reserved:       { sign: -1, label: 'Buyurtmada ishlatildi (band qilindi)' },
  refund_revoked:       { sign: -1, label: 'Qaytarish: bonus bekor qilindi' },
  admin_debit:          { sign: -1, label: 'Admin ayirdi' },
  debt_created:         { sign: 0,  label: 'Bonus qarzi yozildi', debt: 1 },
  debt_repaid:          { sign: 0,  label: "Bonus qarzni to'lashga ketdi", debt: -1 },
  debt_restored:        { sign: 0,  label: 'Qarz qayta tiklandi', debt: 1 }
};

export function checkText(s) {
  switch (s.check) {
    case 'no_history': return "Tarix yo'q";
    case 'unconfirmed': return `Tarix yo'q — ${s.balance} ball balans tarix bilan tasdiqlanmagan`;
    case 'match': return 'Balans tarix bilan mos';
    default: return `Mos emas: tarix bo'yicha ${s.fromHistory} ball`;
  }
}

export const formatTashkent = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: SHOP_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
  }).format(d).replace(',', '');
};

// account: { history: [...], debts: [...], orderNumbers: { [orderId]: number } }
export function summarizeBonusAccount(user, account) {
  const history = Array.isArray(account?.history) ? account.history : [];
  const debts = Array.isArray(account?.debts) ? account.debts : [];
  const numbers = account?.orderNumbers || {};
  const balance = Number(user?.bonusPoints ?? user?.bonus_points ?? 0) || 0;

  const rows = history.map((h) => {
    const k = BONUS_KINDS[h.kind] || { sign: 0, label: h.kind };
    const amount = Number(h.amount) || 0;
    return {
      id: h.id,
      at: h.created_at,
      kind: h.kind,
      label: k.label,
      sign: k.sign,
      debtEffect: k.debt || 0,
      amount,
      signed: k.sign * amount,
      balanceAfter: h.balance_after ?? null,
      orderId: h.order_id || null,
      orderNumber: h.order_id ? (numbers[h.order_id] || h.order_id) : null,
      reason: h.reason || null,
      actor: h.actor || null
    };
  });

  const openDebts = debts
    .filter(d => (Number(d.remaining) || 0) > 0)
    .map(d => ({ id: d.id, orderId: d.order_id, orderNumber: numbers[d.order_id] || d.order_id, role: d.role, amount: Number(d.amount) || 0, remaining: Number(d.remaining) || 0, at: d.created_at }));
  const debtTotal = openDebts.reduce((a, d) => a + d.remaining, 0);

  // history ↔ balance
  //   no_history   — nothing recorded and the balance is 0
  //   unconfirmed  — nothing recorded but the balance is not 0
  //   match / mismatch — the usual check against the recorded history
  const fromHistory = rows.reduce((a, r) => a + r.signed, 0);
  let check;
  if (rows.length === 0) check = balance === 0 ? 'no_history' : 'unconfirmed';
  else check = fromHistory === balance ? 'match' : 'mismatch';
  const matches = check === 'match' ? true : check === 'mismatch' ? false : null;

  return { balance, debtTotal, openDebts, rows, fromHistory, check, matches, complete: account?.complete !== false };
}
