// Role change in «Foydalanuvchilar»: the row, the role filter and the
// counters follow the server's answer without a reload; a refusal keeps the
// previous role and shows an error.
import React, { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }, audit: vi.fn() }));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => async () => true }));
vi.mock('../utils/csvExport', () => ({ exportUsers: vi.fn() }));
vi.mock('../services/auditLog', () => ({ logAuditAction: m.audit, AUDIT_ACTIONS: { USER_UPDATE: 'user.update' } }));

import { AdminContext } from '../context/AdminContext';
import UsersSection from '../components/admin/sections/UsersSection';

const initial = [
  { id: 'u1', name: 'Birinchi Mijoz', role: 'customer', telegramId: 111222333, referralCode: 'AAA111', createdAt: '2026-11-01T10:00:00Z' },
  { id: 'u2', name: 'Ikkinchi Mijoz', role: 'customer', telegramId: 444555666, referralCode: 'BBB222', createdAt: '2026-11-02T10:00:00Z' }
];

function Harness({ updateRole }) {
  const [users, setUsers] = useState(initial);
  // same contract as AdminContext.updateUserRole: change the row only on success
  const updateUserRole = async (id, role) => {
    const saved = await updateRole(id, role);
    setUsers(prev => prev.map(u => (u.id === id ? { ...u, role: saved?.role || role } : u)));
  };
  return (
    <AdminContext.Provider value={{ users, orders: [], updateUserBonusPoints: vi.fn(), updateUserRole }}>
      <UsersSection />
    </AdminContext.Provider>
  );
}

const card = (name) => screen.getByRole('heading', { name }).closest('.a-card');
const roleSelect = (name) => within(card(name)).getByDisplayValue(/Mijoz|Kassir/);
const kpi = () => screen.getByText('Kassirlar', { selector: 'p' }).nextSibling.textContent;
const filterOption = (v) => screen.getByRole('option', { name: new RegExp(`^${v}`) }).textContent;

beforeEach(() => vi.clearAllMocks());

describe('role change', () => {
  test('success: row, counters and filter update without a reload', async () => {
    const updateRole = vi.fn(async (_id, role) => ({ role }));
    render(<Harness updateRole={updateRole} />);
    expect(kpi()).toBe('0');
    await act(async () => { fireEvent.change(roleSelect('Birinchi Mijoz'), { target: { value: 'cashier' } }); });
    expect(updateRole).toHaveBeenCalledWith('u1', 'cashier');
    expect(roleSelect('Birinchi Mijoz').value).toBe('cashier');
    expect(within(card('Birinchi Mijoz')).getByText('Kassir', { selector: '.a-pill' })).toBeTruthy();
    expect(kpi()).toBe('1');
    expect(filterOption('Kassirlar')).toBe('Kassirlar (1)');
    expect(filterOption('Mijozlar')).toBe('Mijozlar (1)');
    // the audit entry is written by the server together with the role — not by the browser
    expect(m.audit).not.toHaveBeenCalled();
    // filter by cashiers shows exactly the changed user
    fireEvent.change(screen.getByDisplayValue(/Barcha rollar/), { target: { value: 'cashier' } });
    expect(screen.queryByRole('heading', { name: 'Ikkinchi Mijoz' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Birinchi Mijoz' })).toBeTruthy();
    // and back again is possible without a reload
    fireEvent.change(screen.getByDisplayValue(/Kassirlar \(/), { target: { value: 'all' } });
    await act(async () => { fireEvent.change(roleSelect('Birinchi Mijoz'), { target: { value: 'customer' } }); });
    expect(updateRole).toHaveBeenLastCalledWith('u1', 'customer');
    expect(kpi()).toBe('0');
  });

  test('server refusal: the previous role stays and an error is shown', async () => {
    const err = Object.assign(new Error('role_forbidden'), { code: 'forbidden' });
    const updateRole = vi.fn().mockRejectedValue(err);
    render(<Harness updateRole={updateRole} />);
    await act(async () => { fireEvent.change(roleSelect('Ikkinchi Mijoz'), { target: { value: 'cashier' } }); });
    expect(roleSelect('Ikkinchi Mijoz').value).toBe('customer');
    expect(kpi()).toBe('0');
    expect(filterOption('Kassirlar')).toBe('Kassirlar (0)');
    expect(m.toast.error).toHaveBeenCalledWith(expect.stringContaining("Rol o'zgartirilmadi: ruxsat yo'q"));
    expect(m.toast.success).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  test('invalid role and server / audit failure keep the previous role with the reason', async () => {
    const updateRole = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('role_invalid_role'), { code: 'invalid_role' }))
      .mockRejectedValueOnce(Object.assign(new Error('audit insert failed'), { code: 'server_error' }));
    render(<Harness updateRole={updateRole} />);
    await act(async () => { fireEvent.change(roleSelect('Birinchi Mijoz'), { target: { value: 'cashier' } }); });
    expect(m.toast.error).toHaveBeenLastCalledWith("Rol o'zgartirilmadi: noto'g'ri rol. Birinchi Mijoz — mijoz bo'lib qoldi");
    await act(async () => { fireEvent.change(roleSelect('Birinchi Mijoz'), { target: { value: 'cashier' } }); });
    expect(m.toast.error).toHaveBeenLastCalledWith("Rol o'zgartirilmadi: server xatosi — rol ham, jurnal yozuvi ham saqlanmadi. Birinchi Mijoz — mijoz bo'lib qoldi");
    expect(roleSelect('Birinchi Mijoz').value).toBe('customer');
    expect(kpi()).toBe('0');
  });

  test('search by Telegram ID and referral code keeps the counters of what is found', () => {
    render(<Harness updateRole={vi.fn()} />);
    const box = screen.getByLabelText('Foydalanuvchilarni qidirish');
    fireEvent.change(box, { target: { value: '444 555' } });
    expect(screen.queryByRole('heading', { name: 'Birinchi Mijoz' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Ikkinchi Mijoz' })).toBeTruthy();
    expect(filterOption('Barcha rollar')).toBe('Barcha rollar (1)');
    fireEvent.change(box, { target: { value: 'aaa111' } });
    expect(screen.getByRole('heading', { name: 'Birinchi Mijoz' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Ikkinchi Mijoz' })).toBeNull();
  });
});
