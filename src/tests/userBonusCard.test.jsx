// Customer card in «Foydalanuvchilar»: balance, debt, bonus history, orders.
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { summarizeBonusAccount, BONUS_KINDS, formatTashkent, checkText } from '../utils/userBonusAccount';
import { AdminContext } from '../context/AdminContext';
import UserBonusCard from '../components/admin/sections/UserBonusCard';

const O1 = '11111111-1111-4111-8111-111111111111';
const O2 = '22222222-2222-4222-8222-222222222222';
const account = {
  history: [
    { id: 1, kind: 'opening_balance', amount: 10000, balance_after: 10000, created_at: '2026-11-28T10:00:00Z' },
    { id: 2, kind: 'bonus_reserved', amount: 4000, balance_after: 6000, order_id: O1, created_at: '2026-11-28T11:00:00Z' },
    { id: 3, kind: 'earned', amount: 2000, balance_after: 8000, order_id: O1, created_at: '2026-11-28T12:00:00Z' },
    { id: 4, kind: 'refund_revoked', amount: 2000, balance_after: 6000, order_id: O2, created_at: '2026-11-28T19:30:00Z' },
    { id: 5, kind: 'debt_created', amount: 3000, balance_after: 6000, order_id: O2, created_at: '2026-11-28T19:30:01Z' },
    { id: 6, kind: 'admin_credit', amount: 500, balance_after: 6500, reason: 'Kompensatsiya', actor: 'admin@ailem.uz', created_at: '2026-11-28T20:00:00Z' }
  ],
  debts: [
    { id: 'd1', order_id: O2, role: 'buyer', amount: 3000, remaining: 3000, created_at: '2026-11-28T19:30:01Z' },
    { id: 'd2', order_id: O1, role: 'referrer', amount: 100, remaining: 0, created_at: '2026-11-28T19:30:01Z' }
  ],
  orderNumbers: { [O1]: 'ORD-1', [O2]: 'ORD-2' },
  complete: true
};
const user = { id: 'u1', name: 'Mijoz', bonusPoints: 6500 };

describe('summarizeBonusAccount', () => {
  test('signs follow admin_bonus_reconciliation; debt rows do not change the balance', () => {
    expect(BONUS_KINDS.debt_repaid.sign).toBe(0);
    expect(BONUS_KINDS.admin_debit.sign).toBe(-1);
    const s = summarizeBonusAccount(user, account);
    expect(s.fromHistory).toBe(6500);
    expect(s.matches).toBe(true);
    expect(s.debtTotal).toBe(3000);
    expect(s.openDebts.map(d => d.orderNumber)).toEqual(['ORD-2']);
    expect(s.rows.find(r => r.id === 6)).toMatchObject({ signed: 500, reason: 'Kompensatsiya', actor: 'admin@ailem.uz' });
  });

  test('four comparison states', () => {
    const a = summarizeBonusAccount(user, account);
    expect([a.check, checkText(a)]).toEqual(['match', 'Balans tarix bilan mos']);
    const b = summarizeBonusAccount({ ...user, bonusPoints: 7000 }, account);
    expect([b.check, checkText(b)]).toEqual(['mismatch', "Mos emas: tarix bo'yicha 6500 ball"]);
    const c = summarizeBonusAccount({ id: 'x', bonusPoints: 0 }, { history: [], debts: [] });
    expect([c.check, checkText(c)]).toEqual(['no_history', "Tarix yo'q"]);
    const d = summarizeBonusAccount({ id: 'x', bonusPoints: 50 }, { history: [], debts: [] });
    expect([d.check, checkText(d)]).toEqual(['unconfirmed', "Tarix yo'q — 50 ball balans tarix bilan tasdiqlanmagan"]);
  });

  test('times are shown in Tashkent', () => {
    expect(formatTashkent('2026-11-28T19:30:00Z')).toBe('29.11.2026 00:30');
  });
});

describe('UserBonusCard', () => {
  const orders = [
    { id: 'ORD-1', dbId: O1, userId: 'u1', status: 'delivered', total: 100000, createdAt: '2026-11-28T11:00:00Z' },
    { id: 'ORD-2', dbId: O2, userId: 'u1', status: 'refunded', total: 50000, createdAt: '2026-11-28T15:00:00Z' },
    { id: 'ORD-X', dbId: 'x', userId: 'someone-else', status: 'approved', total: 1, createdAt: '2026-11-28T15:00:00Z' }
  ];

  async function renderCard(getUserBonusAccount, onOpenOrder = vi.fn()) {
    await act(async () => {
      render(<AdminContext.Provider value={{ orders, getUserBonusAccount }}><UserBonusCard user={user} onOpenOrder={onOpenOrder} /></AdminContext.Provider>);
    });
    return onOpenOrder;
  }

  test('balance, debt, history newest first, own orders only, order links', async () => {
    const onOpenOrder = await renderCard(vi.fn().mockResolvedValue(account));
    expect(screen.getByText('6500 ball')).toBeTruthy();
    expect(screen.getByText('3000 ball')).toBeTruthy();
    expect(screen.getByText('Balans tarix bilan mos')).toBeTruthy();
    const hist = screen.getByRole('group', { name: 'Bonus operatsiyalari tarixi' });
    const firstRow = within(hist).getAllByRole('row')[1];
    expect(firstRow.textContent).toContain("Admin qo'shdi");
    expect(firstRow.textContent).toContain('Kompensatsiya · admin@ailem.uz');
    expect(within(hist).getByText('−2000')).toBeTruthy();
    expect(within(hist).getByText('3000 (qarz +)')).toBeTruthy();
    const ordersBox = screen.getByRole('group', { name: 'Mijoz buyurtmalari' });
    expect(ordersBox.textContent).toContain('Buyurtmalar (2)');
    expect(ordersBox.textContent).not.toContain('ORD-X');
    fireEvent.click(within(screen.getByRole('group', { name: 'Ochiq bonus qarzlari' })).getByText('#ORD-2'));
    expect(onOpenOrder).toHaveBeenCalledWith(O2);
  });

  test('refused / failed read shows its own error, not an empty history', async () => {
    await renderCard(vi.fn().mockRejectedValue(new Error('permission denied')));
    expect(screen.getByRole('alert').textContent).toContain("Bonus tarixini yuklab bo'lmadi");
    expect(screen.queryByText("Tarix yo'q")).toBeNull();
    expect(screen.queryByText(/ball$/)).toBeNull();
  });

  test('customer without history: «Tarix yo\'q»; non-zero balance: not confirmed', async () => {
    const { unmount } = render(<AdminContext.Provider value={{ orders: [], getUserBonusAccount: vi.fn().mockResolvedValue({ history: [], debts: [], orderNumbers: {} }) }}><UserBonusCard user={{ id: 'z', bonusPoints: 0 }} /></AdminContext.Provider>);
    expect(await screen.findByText("Tarix yo'q")).toBeTruthy();
    unmount();
    render(<AdminContext.Provider value={{ orders: [], getUserBonusAccount: vi.fn().mockResolvedValue({ history: [], debts: [], orderNumbers: {} }) }}><UserBonusCard user={{ id: 'z', bonusPoints: 1200 }} /></AdminContext.Provider>);
    expect(await screen.findByText("Tarix yo'q — 1200 ball balans tarix bilan tasdiqlanmagan")).toBeTruthy();
  });
});
