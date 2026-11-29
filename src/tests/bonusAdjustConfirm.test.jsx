// Manual bonus correction: confirmation with customer, action, exact amount
// and reason; cancel sends nothing; one request even on a double click;
// out-of-range amounts are explained.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }, confirm: vi.fn() }));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => m.confirm }));
vi.mock('../utils/csvExport', () => ({ exportUsers: vi.fn() }));
vi.mock('../components/admin/sections/UserBonusCard', () => ({ default: () => null }));

import { AdminContext } from '../context/AdminContext';
import UsersSection from '../components/admin/sections/UsersSection';

const user = { id: 'u1', name: 'Dilnoza Karimova', bonusPoints: 12000, role: 'customer', createdAt: '2026-11-01T10:00:00Z' };

function setup(update = vi.fn().mockResolvedValue({ result: 'ok' })) {
  render(<AdminContext.Provider value={{ users: [user], orders: [], updateUserBonusPoints: update, updateUserRole: vi.fn() }}><UsersSection /></AdminContext.Provider>);
  fireEvent.click(screen.getByTitle("Ballni o'zgartirish"));
  return update;
}
const fill = (amount, reason = 'Kompensatsiya: kechikish') => {
  fireEvent.change(screen.getByLabelText('Bonus miqdori'), { target: { value: amount } });
  fireEvent.change(screen.getByLabelText("Bonus o'zgartirish sababi"), { target: { value: reason } });
};
const confirmText = () => {
  const arg = m.confirm.mock.calls.at(-1)[0];
  const { container } = render(<div>{arg.message}</div>);
  return { arg, text: container.textContent };
};

beforeEach(() => { vi.clearAllMocks(); });

describe('confirmation before a manual correction', () => {
  test('credit: shows customer, action, exact amount, new balance, reason; sends after OK', async () => {
    m.confirm.mockResolvedValue(true);
    const update = setup();
    fill('15000');
    await act(async () => { fireEvent.click(screen.getByTitle("Qo'shish")); });
    const { arg, text } = confirmText();
    expect(arg.title).toBe("Bonus qo'shishni tasdiqlang");
    expect(arg.confirmText).toBe("+15 000 ball qo'shish");
    expect(text).toContain('Mijoz: Dilnoza Karimova');
    expect(text).toContain("Amal: Qo'shish +15 000 ball");
    expect(text).toContain('Balans: 12 000 → 27 000 ball');
    expect(text).toContain('Sabab: Kompensatsiya: kechikish');
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('u1', 15000, 'Kompensatsiya: kechikish');
  });

  test('debit: minus sign and balance after', async () => {
    m.confirm.mockResolvedValue(true);
    const update = setup();
    fill('2000', 'Xato hisob');
    await act(async () => { fireEvent.click(screen.getByTitle('Ayirish')); });
    const { arg, text } = confirmText();
    expect(arg.title).toBe('Bonus ayirishni tasdiqlang');
    expect(text).toContain('Amal: Ayirish −2 000 ball');
    expect(text).toContain('Balans: 12 000 → 10 000 ball');
    expect(update).toHaveBeenCalledWith('u1', -2000, 'Xato hisob');
  });

  test('cancel: nothing is sent, the form stays filled', async () => {
    m.confirm.mockResolvedValue(false);
    const update = setup();
    fill('500');
    await act(async () => { fireEvent.click(screen.getByTitle("Qo'shish")); });
    expect(m.confirm).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Bonus miqdori').value).toBe('500');
    expect(screen.getByTitle("Qo'shish").disabled).toBe(false);
  });

  test('double click: one confirmation, one request; buttons locked while open and saving', async () => {
    let answer, finish;
    m.confirm.mockImplementation(() => new Promise(r => { answer = r; }));
    const update = vi.fn(() => new Promise(r => { finish = r; }));
    setup(update);
    fill('700');
    const add = screen.getByTitle("Qo'shish");
    await act(async () => { fireEvent.click(add); fireEvent.click(add); fireEvent.click(screen.getByTitle('Ayirish')); });
    expect(m.confirm).toHaveBeenCalledTimes(1);
    expect(add.disabled).toBe(true);
    await act(async () => { answer(true); });
    await act(async () => { fireEvent.click(add); });
    expect(update).toHaveBeenCalledTimes(1);
    expect(add.disabled).toBe(true);
    await act(async () => { finish({ result: 'ok' }); });
    expect(update).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['', 'Miqdorni kiriting'],
    ['0', "Miqdor 1 dan 100 000 000 gacha butun son bo'lishi kerak"],
    ['-5', "Miqdor 1 dan 100 000 000 gacha butun son bo'lishi kerak"],
    ['12.5', "Miqdor 1 dan 100 000 000 gacha butun son bo'lishi kerak"],
    ['1e5', "Miqdor 1 dan 100 000 000 gacha butun son bo'lishi kerak"],
    ['100000001', "Miqdor 1 dan 100 000 000 gacha butun son bo'lishi kerak"],
    ['3000000000', "Miqdor 1 dan 100 000 000 gacha butun son bo'lishi kerak"]
  ])('amount "%s" is refused with a clear message, no confirmation', async (value, msg) => {
    const update = setup();
    fill(value);
    await act(async () => { fireEvent.click(screen.getByTitle("Qo'shish")); });
    expect(m.toast.error).toHaveBeenCalledWith(msg);
    expect(m.confirm).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  test('debit above the balance is refused before the confirmation', async () => {
    const update = setup();
    fill('12001');
    await act(async () => { fireEvent.click(screen.getByTitle('Ayirish')); });
    expect(m.toast.error).toHaveBeenCalledWith('Foydalanuvchida faqat 12 000 ball bor');
    expect(m.confirm).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
