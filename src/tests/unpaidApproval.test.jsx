// «Buyurtmalar»: an order whose online payment is not confirmed (audit PAY-01)
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock('../services/telegram', () => ({ notifyUserOrderStatus: vi.fn(), notifyReferrerReward: vi.fn() }));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../utils/export', () => ({ exportOrders: vi.fn(), exportOrderItems: vi.fn() }));

import { AdminContext } from '../context/AdminContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import OrdersSection from '../components/admin/sections/OrdersSection';
import { isManualUnpaidApproval } from '../utils/orderCard';
import { auditEntryView } from '../utils/auditDisplay';
import { formatAuditAction } from '../services/auditLog';

const ord = (id, status, extra = {}) => ({ id, dbId: `db-${id}`, status, createdAt: '2026-12-20T10:00:00+05:00', userName: `Mijoz ${id}`, total: 100000, items: [], paymentMethod: 'payme', ...extra });
const MANUAL = { fulfilled_by: 'admin:x', fulfilled_at: '2026-12-20T11:00:00+05:00' };
const PAID = { fulfilled_by: 'payme:tx', fulfilled_at: '2026-12-20T11:00:00+05:00', paymeState: 2, payme_perform_time: 1797000000000 };
const refusal = (code, status) => Object.assign(new Error(code), { code, status });

function show(orders, ctx = {}) {
  const value = {
    orders, approveOrder: vi.fn().mockResolvedValue({}), undoApproval: vi.fn().mockResolvedValue({}), rejectOrder: vi.fn(), updateOrderStatus: vi.fn(),
    loadAllData: vi.fn(), confirmReturn: vi.fn(), getBonusRecords: vi.fn().mockResolvedValue({ history: [], debts: [] }), getOrderEvents: vi.fn().mockResolvedValue([]), ...ctx
  };
  render(<ConfirmProvider><AdminContext.Provider value={value}><OrdersSection /></AdminContext.Provider></ConfirmProvider>);
  return value;
}
const rowOf = (id) => within(screen.getByText(`#${id}`).closest('tr'));
const dialog = () => within(screen.getByRole('dialog'));
const type = (text) => fireEvent.change(dialog().getByRole('textbox'), { target: { value: text } });
const press = async (target) => { await act(async () => { fireEvent.click(target); }); };

beforeEach(() => vi.clearAllMocks());

describe('approval', () => {
  test('the dialog says the payment is not confirmed and does not go on without a reason', async () => {
    const ctx = show([ord('P1', 'pending')]);
    await press(rowOf('P1').getByText('Tasdiqlash'));
    expect(screen.getByRole('dialog')).toHaveTextContent("to'lov tasdiqlanmagan");
    const ok = dialog().getByRole('button', { name: 'Tasdiqlash' });
    expect(ok).toBeDisabled();
    type('  ab ');
    expect(ok).toBeDisabled();
    type("  Naqd to'landi ");
    expect(ok).toBeEnabled();
    await press(ok);
    expect(ctx.approveOrder).toHaveBeenCalledWith('P1', "Naqd to'landi");
    expect(m.toast.success).toHaveBeenCalled();
  });

  test('cancelling sends nothing', async () => {
    const ctx = show([ord('P1', 'pending')]);
    await press(rowOf('P1').getByText('Tasdiqlash'));
    type("Naqd to'landi");
    await press(dialog().getByRole('button', { name: 'Bekor qilish' }));
    expect(ctx.approveOrder).not.toHaveBeenCalled();
  });

  test('a payment in progress is explained at once, without asking for a reason', async () => {
    const ctx = show([ord('P1', 'pending', { paymeState: 1 })]);
    await press(rowOf('P1').getByText('Tasdiqlash'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ctx.approveOrder).not.toHaveBeenCalled();
    expect(m.toast.error).toHaveBeenCalledWith(expect.stringContaining('Payme'));
  });

  test('a stuck payment marked for review can still be approved', async () => {
    const ctx = show([ord('P1', 'pending', { paymeState: 1, paymeReviewRequiredAt: '2026-12-20T23:00:00Z' })]);
    await press(rowOf('P1').getByText('Tasdiqlash'));
    type("Payme kabinetida to'langan");
    await press(dialog().getByRole('button', { name: 'Tasdiqlash' }));
    expect(ctx.approveOrder).toHaveBeenCalledOnce();
  });

  test('a payment the list does not know about yet: the server refusal is explained', async () => {
    show([ord('P1', 'pending')], { approveOrder: vi.fn().mockRejectedValue(refusal('payment_open', 'pending')) });
    await press(rowOf('P1').getByText('Tasdiqlash'));
    type("Naqd to'landi");
    await press(dialog().getByRole('button', { name: 'Tasdiqlash' }));
    expect(m.toast.error).toHaveBeenCalledWith(expect.stringContaining('Payme'));
  });

  test('bulk approval asks for one reason and sends it with every order', async () => {
    const ctx = show([ord('P1', 'pending'), ord('P2', 'pending')]);
    await press(screen.getAllByRole('checkbox')[0]);
    const bulk = screen.getAllByRole('combobox').find(s => [...s.options].some(o => o.value === 'Approve'));
    fireEvent.change(bulk, { target: { value: 'Approve' } });
    await press(screen.getByText("Qo'llash"));
    expect(screen.getByRole('dialog')).toHaveTextContent("to'lov tasdiqlanmagan");
    type("Naqd to'landi");
    await press(dialog().getByRole('button', { name: 'Tasdiqlash (2)' }));
    await waitFor(() => expect(ctx.approveOrder.mock.calls).toEqual([['P1', "Naqd to'landi"], ['P2', "Naqd to'landi"]]));
  });
});

describe('after a manual approval', () => {
  test('the list marks orders approved without a confirmed payment, and only those', () => {
    show([ord('M1', 'approved', MANUAL), ord('M2', 'shipped', MANUAL), ord('Y1', 'approved', PAID), ord('P1', 'pending'), ord('R1', 'rejected')]);
    const marked = (id) => rowOf(id).queryByText("To'lov tasdiqlanmagan") !== null;
    expect(['M1', 'M2', 'Y1', 'P1', 'R1'].map(marked)).toEqual([true, true, false, false, false]);
  });

  test('only a manual approval that is not shipped yet can be undone, with a reason', async () => {
    const ctx = show([ord('M1', 'approved', MANUAL), ord('M2', 'shipped', MANUAL), ord('Y1', 'approved', PAID)]);
    expect(rowOf('M2').queryByText('Tasdiqni bekor qilish')).toBeNull();
    expect(rowOf('Y1').queryByText('Tasdiqni bekor qilish')).toBeNull();
    await press(rowOf('M1').getByText('Tasdiqni bekor qilish'));
    const ok = dialog().getByRole('button', { name: 'Tasdiqni bekor qilish' });
    expect(ok).toBeDisabled();
    type('Pul tushmagan');
    await press(ok);
    expect(ctx.undoApproval).toHaveBeenCalledWith('M1', 'Pul tushmagan');
    expect(m.toast.success).toHaveBeenCalled();
  });

  test.each([
    ['used bonuses without a recorded amount', { bonus_points_used: 100, bonus_earned: 0 }, true],
    ['earned bonuses without a record', { bonus_points_used: 0, bonus_earned: null }, true],
    ['the amount taken at approval is recorded', { bonus_points_used: 100, approval_bonus_deducted: 30, bonus_earned: 0 }, false],
    ['a reservation made at checkout', { bonus_points_used: 100, bonus_reservation: 'spent', bonus_earned: 0 }, false]
  ])('the undo dialog promises only what will be returned: %s', async (_name, fields, warns) => {
    show([ord('M1', 'approved', { ...MANUAL, ...fields })]);
    await press(rowOf('M1').getByText('Tasdiqni bekor qilish'));
    const text = screen.getByRole('dialog').textContent;
    expect(text.includes("qo'lda tekshirish kerak")).toBe(warns);
    expect(text.includes('ishlatilgan bonuslar mijozga qaytariladi')).toBe(!warns);
  });

  test('when the database asks for a bonus check, the message is a warning and not a success', async () => {
    show([ord('M1', 'approved', { ...MANUAL, bonus_earned: 0 })], { undoApproval: vi.fn().mockResolvedValue({ result: 'undone', refund: { needs_reconciliation: true } }) });
    await press(rowOf('M1').getByText('Tasdiqni bekor qilish'));
    type('Pul tushmagan');
    await press(dialog().getByRole('button', { name: 'Tasdiqni bekor qilish' }));
    expect(m.toast.success).not.toHaveBeenCalled();
    expect(m.toast.warning).toHaveBeenCalledWith(expect.stringContaining('Sverka'));
  });

  test('a refused undo says the current status', async () => {
    show([ord('M1', 'approved', MANUAL)], { undoApproval: vi.fn().mockRejectedValue(refusal('not_approved', 'shipped')) });
    await press(rowOf('M1').getByText('Tasdiqni bekor qilish'));
    type('Pul tushmagan');
    await press(dialog().getByRole('button', { name: 'Tasdiqni bekor qilish' }));
    expect(m.toast.error).toHaveBeenCalledWith(expect.stringContaining("Jo'natilgan"));
  });

  test('the order card does not call an undone approval a refund of money', async () => {
    show([ord('U1', 'rejected', { refundedAt: '2026-12-20T12:00:00Z', refund: { kind: 'approval_undone', source: 'admin_undo', stock: 'returned', bonus_returned: 0, bonus_revoked: 1000 } })]);
    await press(rowOf('U1').getByText("Ko'rish"));
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent('Tasdiq bekor qilingan');
    expect(note).not.toHaveTextContent('Pul qaytarilgan');
  });
});

test('a Click payment confirmed by Click is not a manual unpaid approval', () => {
  expect(isManualUnpaidApproval({ status: 'approved', fulfilled_by: 'click:1', click_complete_time: 1797000000000 })).toBe(false);
  expect(isManualUnpaidApproval({ status: 'approved' })).toBe(false);   // old order: nothing recorded
});

test('the journal shows both actions with their reason in Uzbek', () => {
  expect(formatAuditAction('order.approve_undo')).not.toBe('order.approve_undo');
  const view = auditEntryView({ action: 'order.approve_undo', entity_type: 'order', entity_id: 'o1', metadata: JSON.stringify({ name: 'ORD-1', reason: 'Pul tushmagan' }) });
  expect(view.name).toBe('ORD-1');
  expect(view.details).toContainEqual({ key: 'reason', label: 'Sabab', text: 'Pul tushmagan' });
  const stock = auditEntryView({ action: 'order.stock_return', entity_type: 'order', entity_id: 'o1', metadata: JSON.stringify({ result: 'returned', step: 'refund', source: 'admin_undo' }) });
  expect(stock.details.find(d => d.key === 'step').text).toBe('admin tasdiqni bekor qildi');
});
