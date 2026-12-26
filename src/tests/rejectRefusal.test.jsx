// «Rad etish» refused for a processed order: the message explains what to do,
// from the order as it is now (payment / refund logic unchanged)
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { rejectRefusalMessage } from '../utils/orderCard';

const m = vi.hoisted(() => ({ confirm: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock('../services/telegram', () => ({ notifyUserOrderStatus: vi.fn(), notifyReferrerReward: vi.fn() }));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => m.confirm }));
vi.mock('../utils/export', () => ({ exportOrders: vi.fn(), exportOrderItems: vi.fn() }));
vi.mock('../utils/shippingLabel', () => ({ printShippingLabel: vi.fn(), printMultipleLabels: vi.fn() }));
vi.mock('../utils/packingSlip', () => ({ printPackingSlip: vi.fn(), printMultiplePackingSlips: vi.fn() }));
import { AdminContext } from '../context/AdminContext';
import OrdersSection from '../components/admin/sections/OrdersSection';

const refused = (code, status, order) => Object.assign(new Error(code), { code, status, order });
const PAYME_PAID = { status: 'approved', paymentMethod: 'payme', paymeState: 2, payme_perform_time: 1795800000000 };
const PAYME_SHIPPED = { status: 'shipped', paymentMethod: 'payme', paymeState: 2, payme_perform_time: 1795800000000 };
const CASH = { status: 'completed', paymentMethod: 'cash', paymeState: 0 };
const MANUAL = { status: 'approved', paymentMethod: 'payme', paymeState: 0, fulfilled_by: 'admin:x', fulfilled_at: '2026-11-28T10:00:00Z' };
const SCREENSHOT = { status: 'approved', payment_screenshot: 'https://x/y.jpg', paymeState: 0 };
const REFUNDED = { status: 'refunded', paymentMethod: 'payme', paymeState: -2 };
const RETURNING = { status: 'return_pending', paymentMethod: 'payme', paymeState: -2 };

const PAYME_TEXT = (label) => `Buyurtma holati: ${label}. To'lov Payme orqali tasdiqlangan, uni rad etib bo'lmaydi. Pulni qaytarish uchun Payme Business kabinetini oching — Ailem qaytarish natijasini o'zi qayta ishlaydi (ombor va bonuslar). Holat o'zgartirilmadi.`;
const NOT_AVAILABLE = (label) => `Buyurtma holati: ${label}. Naqd yoki qo'lda to'langan buyurtmani admin paneldan qaytarish hozircha mavjud emas. Holat o'zgartirilmadi.`;
const UNDO = "Buyurtma holati: Tasdiqlangan. Buyurtmani admin tasdiqlagan. Qaytarish uchun «Tasdiqni bekor qilish» ni bosing. Holat o'zgartirilmadi.";

describe('message by case', () => {
  test('Payme payment confirmed → Payme Business cabinet', () => {
    expect(rejectRefusalMessage({ code: 'already_processed', status: 'approved' }, PAYME_PAID)).toBe(PAYME_TEXT('Tasdiqlangan'));
    expect(rejectRefusalMessage({ code: 'already_processed', status: 'shipped' }, PAYME_SHIPPED)).toBe(PAYME_TEXT("Jo'natilgan"));
  });
  test('cash → not available yet; approved by an admin without a Payme confirmation → undo', () => {
    expect(rejectRefusalMessage({ code: 'already_processed', status: 'completed' }, CASH)).toBe(NOT_AVAILABLE('Bajarilgan'));
    expect(rejectRefusalMessage({ code: 'already_processed', status: 'approved' }, MANUAL)).toBe(UNDO);
    expect(rejectRefusalMessage({ code: 'already_processed', status: 'approved' }, SCREENSHOT)).toBe(NOT_AVAILABLE('Tasdiqlangan'));
  });
  test('refund already started / finished → current status', () => {
    expect(rejectRefusalMessage({ code: 'already_processed', status: 'refunded' }, REFUNDED))
      .toBe("Buyurtma holati: Qaytarilgan. Pul qaytarish allaqachon boshlangan yoki yakunlangan — qayta rad etish kerak emas. Holat o'zgartirilmadi.");
    expect(rejectRefusalMessage({ code: 'already_processed', status: 'return_pending' }, RETURNING))
      .toBe("Buyurtma holati: Qaytarish kutilmoqda. Pul qaytarish allaqachon boshlangan yoki yakunlangan — qayta rad etish kerak emas. Mahsulot qaytib kelganda «Qabul qilindi» ni bosing. Holat o'zgartirilmadi.");
  });
  test('other refusals unchanged', () => {
    expect(rejectRefusalMessage({ code: 'already_rejected' }, {})).toBe('Buyurtma allaqachon rad etilgan.');
    expect(rejectRefusalMessage({ code: 'something' }, {})).toBe("Buyurtmani rad etishda xatolik. Qayta urinib ko'ring.");
  });
});

describe('in «Buyurtmalar»: the list was stale, the order is reloaded after the refusal', () => {
  beforeEach(() => { vi.clearAllMocks(); m.confirm.mockResolvedValue(true); });
  const listed = { id: 'ORD-X', dbId: 'db-X', status: 'pending', createdAt: '2026-11-28T10:00:00Z', userName: 'X', total: 100000, items: [], paymentMethod: 'payme', paymeState: 0 };
  const run = async (fresh) => {
    const value = { orders: [listed], approveOrder: vi.fn(), updateOrderStatus: vi.fn(), loadAllData: vi.fn(), confirmReturn: vi.fn(), getBonusRecords: vi.fn().mockResolvedValue({ history: [], debts: [] }), getOrderEvents: vi.fn().mockResolvedValue([]),
      rejectOrder: vi.fn().mockRejectedValue(refused('already_processed', fresh.status, { ...listed, ...fresh })) };
    render(<AdminContext.Provider value={value}><OrdersSection /></AdminContext.Provider>);
    await act(async () => { fireEvent.click(within(screen.getByText('#ORD-X').closest('tr')).getByText('Rad etish')); });
    return m.toast.error.mock.calls.at(-1)[0];
  };
  test('paid through Payme meanwhile', async () => { expect(await run(PAYME_PAID)).toBe(PAYME_TEXT('Tasdiqlangan')); });
  test('approved manually meanwhile', async () => { expect(await run(MANUAL)).toBe(UNDO); });
  test('refunded meanwhile', async () => { expect(await run(REFUNDED)).toContain('Buyurtma holati: Qaytarilgan. Pul qaytarish allaqachon'); });
});
