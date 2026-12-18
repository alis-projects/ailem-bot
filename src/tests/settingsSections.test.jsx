// «Ombor ogohlantirishlari» and «Aksiyalar» (admin launch review 2026-11-30)
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  get: vi.fn(), updateInv: vi.fn(), adminUpdate: vi.fn(), upload: vi.fn(), confirm: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}));
vi.mock('../services/api', () => ({
  settingsAPI: { getAdminSettings: m.get, updateInventorySettings: m.updateInv, _adminUpdate: m.adminUpdate },
  storageAPI: { uploadImage: m.upload },
  usersAPI: {}
}));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => m.confirm }));

import { AdminContext } from '../context/AdminContext';
import { AdminExitGuardContext, createExitGuardRegistry } from '../components/admin/exitGuard';
import InventorySettingsSection, { parseThreshold } from '../components/admin/sections/InventorySettingsSection';
import { PromotionsContent, saleTimerError } from '../components/admin/sections/PromotionsSection';

beforeEach(() => {
  vi.clearAllMocks();
  m.updateInv.mockImplementation(async (v) => v);
  m.adminUpdate.mockImplementation(async (v) => v);
  m.confirm.mockResolvedValue(false);
});

describe('«Ombor ogohlantirishlari» threshold', () => {
  const open = async () => {
    await act(async () => {
      render(<AdminContext.Provider value={{ products: [] }}><InventorySettingsSection /></AdminContext.Provider>);
    });
  };
  const field = () => screen.getByLabelText('Kam zaxira chegarasi');
  const save = () => screen.getByRole('button', { name: /Saqlash/ });

  test('parseThreshold', () => {
    expect(parseThreshold('0')).toBe(0);
    expect(parseThreshold(' 25 ')).toBe(25);
    for (const bad of ['', ' ', '-1', '1.5', '1001', 'abc']) expect(parseThreshold(bad), bad).toBeNull();
  });

  test('a saved 0 is shown as 0; focus / blur saves nothing; «Saqlash» saves once', async () => {
    m.get.mockResolvedValue({ inventory: { low_stock_threshold: 0 } });
    await open();
    expect(field().value).toBe('0');
    fireEvent.focus(field()); fireEvent.blur(field());
    expect(save().disabled).toBe(true);
    fireEvent.change(field(), { target: { value: '15' } });
    fireEvent.blur(field());
    expect(m.updateInv).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(save()); });
    expect(m.updateInv).toHaveBeenCalledTimes(1);
    expect(m.updateInv).toHaveBeenCalledWith({ low_stock_threshold: 15 });
  });

  test('empty field is not saved as 0', async () => {
    m.get.mockResolvedValue({ inventory: { low_stock_threshold: 12 } });
    await open();
    fireEvent.change(field(), { target: { value: '' } });
    expect(save().disabled).toBe(true);
    await act(async () => { fireEvent.keyDown(field(), { key: 'Enter' }); });
    expect(m.updateInv).not.toHaveBeenCalled();
    expect(m.toast.error).toHaveBeenCalledWith("Chegara 0 dan 1000 gacha butun son bo'lishi kerak");
  });

  test('failed load: no field with a default value, nothing can be saved, retry', async () => {
    m.get.mockRejectedValueOnce(new Error('network'));
    await open();
    expect(screen.queryByLabelText('Kam zaxira chegarasi')).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/yuklanmadi/);
    m.get.mockResolvedValue({ inventory: { low_stock_threshold: 7 } });
    await act(async () => { fireEvent.click(screen.getByText('Qayta yuklash')); });
    expect(field().value).toBe('7');
    expect(m.updateInv).not.toHaveBeenCalled();
  });
});

describe('«Aksiyalar»', () => {
  const banners = [{ title: 'Yangi kolleksiya', subtitle: 's', imageUrl: 'https://x/a.jpg', enabled: true }];
  let registry;
  const open = async () => {
    registry = createExitGuardRegistry();
    await act(async () => {
      render(<AdminExitGuardContext.Provider value={registry}><PromotionsContent /></AdminExitGuardContext.Provider>);
    });
  };

  test('saleTimerError', () => {
    expect(saleTimerError({ enabled: false, endDate: '' })).toBeNull();
    expect(saleTimerError({ enabled: true, endDate: '2026-12-31 23:59:00' })).toBeNull();
    for (const bad of ['', ':00', 'abc', '2026-13-45 99:99:00']) expect(saleTimerError({ enabled: true, endDate: bad }), bad).toMatch(/tugash sanasi tanlanmagan/);
  });

  test('no saved timer: banner edits can still be saved (save bar appears)', async () => {
    m.get.mockResolvedValue({ banners, sale_timer: null });
    await open();
    expect(screen.queryByText("Saqlanmagan o'zgarishlar bor")).toBeNull();
    fireEvent.click(screen.getByText("Banner qo'shish"));
    expect(screen.getByText("Saqlanmagan o'zgarishlar bor")).toBeTruthy();
  });

  test('saving new banners also sends the timer in the same request', async () => {
    const saleTimer = { endDate: '2026-12-31 23:59:00', enabled: true };
    m.get.mockResolvedValue({ banners, sale_timer: saleTimer });
    await open();
    fireEvent.click(screen.getByText("Banner qo'shish"));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: "O'zgarishlarni saqlash" })); });
    expect(m.adminUpdate).toHaveBeenCalledExactlyOnceWith({
      banners: [...banners, expect.objectContaining({ title: 'Yangi banner' })],
      sale_timer: saleTimer
    });
    expect(screen.queryByText("Saqlanmagan o'zgarishlar bor")).toBeNull();
  });

  test('edits the app banner copy and button, and refuses an invalid destination', async () => {
    m.get.mockResolvedValue({ banners, sale_timer: null });
    await open();
    fireEvent.click(screen.getByText("Banner qo'shish"));
    fireEvent.change(screen.getByLabelText('Banner sarlavhasi'), { target: { value: 'Yangi kolleksiya' } });
    fireEvent.change(screen.getByLabelText('Qo‘shimcha matn'), { target: { value: 'Uy uchun yangi mahsulotlar' } });
    fireEvent.change(screen.getByLabelText('Tugma matni'), { target: { value: 'Xarid qilish' } });
    const destination = screen.getByLabelText('Tugma havolasi');
    fireEvent.change(destination, { target: { value: '//example.test' } });
    const save = screen.getByRole('button', { name: "O'zgarishlarni saqlash" });
    fireEvent.click(save);
    expect(m.adminUpdate).not.toHaveBeenCalled();
    expect(m.toast.error).toHaveBeenCalledWith(expect.stringContaining('Tugma matni'));
    fireEvent.change(destination, { target: { value: '/shop' } });
    await act(async () => { fireEvent.click(save); });
    expect(m.adminUpdate).toHaveBeenCalledExactlyOnceWith({
      banners: [banners[0], expect.objectContaining({
        title: 'Yangi kolleksiya',
        subtitle: 'Uy uchun yangi mahsulotlar',
        buttonLabel: 'Xarid qilish',
        buttonUrl: '/shop'
      })],
      sale_timer: { enabled: false, endDate: '' }
    });
  });

  test('unsaved changes: leaving asks; cancelling keeps the section', async () => {
    m.get.mockResolvedValue({ banners, sale_timer: { endDate: '2026-12-31 23:59:00', enabled: true } });
    await open();
    expect(await registry.canLeave()).toBe(true);
    fireEvent.click(screen.getByText("Banner qo'shish"));
    let ok;
    await act(async () => { ok = await registry.canLeave(); });
    expect(ok).toBe(false);
    expect(m.confirm.mock.calls[0][0].title).toBe("Saqlanmagan o'zgarishlar");
  });

  test('enabled timer without a date is not saved', async () => {
    m.get.mockResolvedValue({ banners, sale_timer: { endDate: '', enabled: true } });
    await open();
    fireEvent.click(screen.getByText("Banner qo'shish"));
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /Saqlash|saqlash/ })[0]); });
    expect(m.adminUpdate).not.toHaveBeenCalled();
    expect(m.toast.error.mock.calls[0][0]).toMatch(/tugash sanasi tanlanmagan/);
  });

  test('failed load: no editor (an empty list can never be saved over the banners)', async () => {
    m.get.mockRejectedValueOnce(new Error('network'));
    await open();
    expect(screen.getByRole('alert').textContent).toMatch(/Aksiyalar yuklanmadi/);
    expect(screen.queryByText("Banner qo'shish")).toBeNull();
  });
});
