// «Bonus sozlamalari»: saved only on «Saqlash», empty field is an error,
// an explicit 0 is a valid value that switches the bonus off.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}));
vi.mock('../services/api', () => ({ settingsAPI: { getAdminSettings: m.get, updateBonusConfig: m.update } }));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
import BonusSettingsSection, { parsePercent } from '../components/admin/sections/BonusSettingsSection';

const commission = () => screen.getByLabelText(/Taklif komissiyasi foizi/);
const purchase = () => screen.getByLabelText(/Xarid bonusi foizi/);
const saveBtn = () => screen.getByRole('button', { name: 'Saqlash' });
const type = (el, v) => fireEvent.change(el, { target: { value: v } });

async function open(cfg = { purchaseBonus: 1, referralCommission: 3 }) {
  m.get.mockResolvedValue({ bonus_config: cfg });
  await act(async () => { render(<BonusSettingsSection />); });
}

beforeEach(() => {
  vi.clearAllMocks();
  m.update.mockImplementation(async (c) => c);
});

describe('parsePercent', () => {
  test('empty is an error, 0..100 whole numbers are values', () => {
    expect(parsePercent('').error).toMatch(/Foizni kiriting/);
    expect(parsePercent('   ').error).toMatch(/Foizni kiriting/);
    expect(parsePercent('0')).toEqual({ value: 0 });
    expect(parsePercent(' 15 ')).toEqual({ value: 15 });
    expect(parsePercent('100')).toEqual({ value: 100 });
    for (const bad of ['101', '-1', '1.5', '1,5', '1e1', 'abc', '5%']) expect(parsePercent(bad).error, bad).toMatch(/0 dan 100 gacha/);
  });
});

describe('BonusSettingsSection', () => {
  test('typing a percentage writes nothing; one save on «Saqlash» with the final values', async () => {
    await open();
    // typing 1 → 12 → 125 → 12 → 15, as keystrokes in the field
    for (const v of ['', '1', '12', '125', '12', '1', '15']) type(purchase(), v);
    for (const v of ['', '5']) type(commission(), v);
    expect(m.update).not.toHaveBeenCalled();
    expect(screen.getByText(/Saqlanmagan o'zgarishlar bor/)).toBeTruthy();
    await act(async () => { fireEvent.click(saveBtn()); });
    expect(m.update).toHaveBeenCalledTimes(1);
    expect(m.update).toHaveBeenCalledWith({ purchaseBonus: 15, referralCommission: 5 });
    expect(m.toast.success).toHaveBeenCalledWith('Bonus sozlamalari saqlandi');
    expect(document.querySelector('[data-saved="purchaseBonus"]').textContent).toBe('Saqlangan: 15%');
    expect(saveBtn().disabled).toBe(true); // nothing left to save
  });

  test('empty field: error, «Saqlash» disabled, Enter does not save', async () => {
    await open();
    type(purchase(), '');
    expect(document.querySelector('[data-msg="purchaseBonus"]').textContent).toMatch(/Foizni kiriting/);
    expect(purchase().getAttribute('aria-invalid')).toBe('true');
    expect(saveBtn().disabled).toBe(true);
    await act(async () => { fireEvent.submit(saveBtn().closest('form')); });
    expect(m.update).not.toHaveBeenCalled();
    type(purchase(), '101');
    expect(document.querySelector('[data-msg="purchaseBonus"]').textContent).toMatch(/0 dan 100 gacha/);
    expect(saveBtn().disabled).toBe(true);
  });

  test('explicit 0 is saved as 0 and shown as switched off', async () => {
    await open();
    type(purchase(), '0');
    type(commission(), '0');
    expect(document.querySelector('[data-msg="purchaseBonus"]').textContent).toMatch(/Xarid bonusi o'chirilgan/);
    expect(document.querySelector('[data-msg="referralCommission"]').textContent).toMatch(/Taklif komissiyasi o'chirilgan/);
    expect(screen.getAllByText(/^0 (ball|so'm)$/)).toHaveLength(2);
    await act(async () => { fireEvent.click(saveBtn()); });
    expect(m.update).toHaveBeenCalledWith({ purchaseBonus: 0, referralCommission: 0 });
  });

  test('a saved 0 loads as 0 (not replaced by a default)', async () => {
    await open({ purchaseBonus: 0, referralCommission: 0 });
    expect(purchase().value).toBe('0');
    expect(commission().value).toBe('0');
    expect(document.querySelector('[data-msg="purchaseBonus"]').textContent).toMatch(/o'chirilgan/);
  });

  test('«Bekor qilish» returns the saved values without a request', async () => {
    await open();
    type(purchase(), '40');
    fireEvent.click(screen.getByRole('button', { name: 'Bekor qilish' }));
    expect(purchase().value).toBe('1');
    expect(m.update).not.toHaveBeenCalled();
    expect(screen.getByText("O'zgarishlar yo'q")).toBeTruthy();
  });

  test('server refusal: form keeps the typed values, saved stays, error with the reason', async () => {
    await open();
    m.update.mockRejectedValueOnce(Object.assign(new Error('settings_forbidden'), { code: 'forbidden' }));
    type(purchase(), '7');
    await act(async () => { fireEvent.click(saveBtn()); });
    expect(m.toast.error).toHaveBeenCalledWith("Sozlamalar saqlanmadi: ruxsat yo'q. Avvalgi qiymatlar amal qiladi");
    expect(purchase().value).toBe('7');
    expect(document.querySelector('[data-saved="purchaseBonus"]').textContent).toBe('Saqlangan: 1%');
  });

  test('load failure: no form with made-up defaults, so nothing can be saved', async () => {
    m.get.mockRejectedValue(new Error('down'));
    await act(async () => { render(<BonusSettingsSection />); });
    expect(screen.getByRole('alert').textContent).toMatch(/yuklab bo'lmadi/);
    expect(screen.queryByRole('button', { name: 'Saqlash' })).toBeNull();
    expect(screen.queryByLabelText(/Xarid bonusi foizi/)).toBeNull();
  });
});
