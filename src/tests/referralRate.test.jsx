// «Takliflarim»: the referral commission rate comes from the server
// (/api/referral-rate, same rule as payment_internal.fulfill_order); 0 = off;
// on a load error no percentage is shown (no 3 % fallback).
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { appliedReferralRate, jsonNum } from '../lib/referralRate';

const m = vi.hoisted(() => ({ row: null, error: null, select: vi.fn() }));
vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({
    from: (table) => ({
      select: (cols) => { m.select(table, cols); return { eq: () => ({ maybeSingle: async () => ({ data: m.row, error: m.error }) }) }; }
    })
  })
}));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../utils/referralSharing', () => ({ generateReferralLink: (c) => `https://t.me/x?start=${c}`, shareReferralLink: vi.fn() }));
import { GET } from '../../app/api/referral-rate/route';
import { UserContext } from '../context/UserContext';
import ReferralsPage from '../components/pages/ReferralsPage';

describe('rule = payment_internal.json_num + default 3', () => {
  test.each([
    [{ purchaseBonus: 1, referralCommission: 3 }, 3],
    [{ referralCommission: 0 }, 0],
    [{ referralCommission: 7 }, 7],
    [{ referralCommission: 2.5 }, 2.5],
    [{ referralCommission: ' 7 ' }, 7],
    [{ referralCommission: '0' }, 0],
    [{ referralCommission: 'abc' }, 3],
    [{ referralCommission: null }, 3],
    [{ referralCommission: true }, 3],
    [{}, 3],
    [null, 3]
  ])('%j → %s', (cfg, rate) => expect(appliedReferralRate(cfg)).toBe(rate));
  test('jsonNum', () => {
    expect(jsonNum('1.5')).toBe(1.5);
    expect(jsonNum('1e2')).toBe(null);
    expect(jsonNum(Infinity)).toBe(null);
  });
});

describe('GET /api/referral-rate', () => {
  beforeEach(() => { m.row = null; m.error = null; m.select.mockClear(); });
  const call = async (ip = `10.0.0.${Math.floor(Math.random() * 250)}`) => {
    const res = await GET(new Request('http://localhost/api/referral-rate', { headers: { 'x-forwarded-for': ip } }));
    return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
  };
  test('answers only the applied rate', async () => {
    m.row = { bonus_config: { purchaseBonus: 1, referralCommission: 7 } };
    expect(await call()).toEqual({ status: 200, cache: 'no-store', body: { rate: 7, enabled: true } });
    expect(m.select).toHaveBeenCalledWith('app_settings', 'bonus_config');
  });
  test('0 → enabled false; purchase bonus is never sent', async () => {
    m.row = { bonus_config: { purchaseBonus: 1, referralCommission: 0 } };
    const r = await call();
    expect(r.body).toEqual({ rate: 0, enabled: false });
    expect(JSON.stringify(r.body)).not.toMatch(/purchase/i);
  });
  test('no settings row → default 3, like the payment function', async () => {
    m.row = null;
    expect((await call()).body).toEqual({ rate: 3, enabled: true });
  });
  test('database error → 503, no rate', async () => {
    m.error = { message: 'down' };
    expect(await call()).toEqual({ status: 503, cache: 'no-store', body: { error: 'unavailable' } });
  });
});

describe('ReferralsPage', () => {
  const user = { name: 'Test', referralCode: 'ABC123', referrals: 2, isGuest: false };
  const answer = (status, body) => vi.fn(async () => ({ ok: status === 200, status, json: async () => body }));
  const shown = () => document.querySelector('[data-referral-rate]');
  async function open() {
    await act(async () => { render(<UserContext.Provider value={{ user }}><ReferralsPage /></UserContext.Provider>); });
  }
  beforeEach(() => { localStorage.setItem('bonusConfig', JSON.stringify({ referralCommission: 10 })); });
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

  test.each([[3, '3%'], [7, '7%'], [2.5, '2,5%']])('rate %s is shown as %s (not the 10 %% in localStorage)', async (rate, text) => {
    vi.stubGlobal('fetch', answer(200, { rate, enabled: true }));
    await open();
    expect(fetch).toHaveBeenCalledWith('/api/referral-rate', { cache: 'no-store' });
    expect(shown().textContent).toBe(`Har bir taklif qilingan do'stingizning birinchi xarididan ${text} komissiya olasiz!`);
    expect(screen.getByText(`Do'stingiz birinchi xaridida mahsulotlar uchun pul bilan to'lagan summadan ${text} komissiya olasiz`)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/10%/);
  });

  test('0 % → commission switched off, no percentage promised', async () => {
    vi.stubGlobal('fetch', answer(200, { rate: 0, enabled: false }));
    await open();
    expect(shown().textContent).toMatch(/Taklif komissiyasi hozircha o'chirilgan/);
    expect(screen.getByText("Taklif komissiyasi hozircha o'chirilgan")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d+(,\d+)?% komissiya/);
  });

  test('load error → message and retry, never 3 %', async () => {
    vi.stubGlobal('fetch', answer(503, { error: 'unavailable' }));
    await open();
    expect(screen.getByRole('alert').textContent).toMatch(/Komissiya foizini yuklab bo'lmadi/);
    expect(document.body.textContent).not.toMatch(/\d+(,\d+)?%/);
    expect(screen.getByText("Komissiya foizi hozir ko'rsatilmaydi")).toBeTruthy();
    // retry succeeds
    vi.stubGlobal('fetch', answer(200, { rate: 7, enabled: true }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Qayta urinish/ })); });
    expect(shown().textContent).toMatch(/7% komissiya/);
  });

  test('network failure and a malformed answer are errors too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await open();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  test('malformed 200 answer → error, no number', async () => {
    vi.stubGlobal('fetch', answer(200, { rate: null }));
    await open();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d+%/);
  });
});
