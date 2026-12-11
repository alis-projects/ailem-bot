// «Olib ketish punktlari» / «Yetkazib berish narxlari» (admin launch review
// 2026-11-30): writes go through admin RPCs (add-delivery-admin-rpcs.sql);
// before, every save was refused (403) because the browser has no write access.
import React, { useContext } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  rates: [],
  points: [],
  confirm: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}));

vi.mock('../lib/supabase', () => {
  const table = (name) => {
    const q = {
      select: () => q, order: () => q, eq: () => q,
      then: (res) => res({ data: name === 'shipping_rates' ? m.rates : m.points, error: null })
    };
    return q;
  };
  return { supabase: { rpc: (...a) => m.rpc(...a), from: table, auth: { getSession: async () => ({ data: { session: null } }) } } };
});
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => m.confirm }));

import { shippingRatesAPI, pickupPointsAPI } from '../services/api';
import { ShippingRatesContext, ShippingRatesProvider } from '../context/ShippingRatesContext';
import { PickupPointsContext, PickupPointsProvider } from '../context/PickupPointsContext';
import { PickupPointsContent, ShippingRatesContent } from '../components/admin/sections/DeliverySettingsSection';

const dbRate = (o) => ({ id: o.id, courier: o.courier, state: o.state, first_kg: o.first_kg ?? 21000, additional_kg: o.additional_kg ?? 5000, payment_type: 'prepaid' });
// production pickup_points: integer id, no name column
const dbPoint = (o) => ({ id: o.id, courier_service: o.courier, state: o.state, city: o.city, address: o.address, working_hours: '9-18', phone: null, active: o.active ?? true, display_order: 1 });

beforeEach(() => {
  vi.clearAllMocks();
  m.rates = [dbRate({ id: 'r1', courier: 'UzPost', state: 'Toshkent' })];
  m.points = [
    dbPoint({ id: 1, courier: 'UzPost', state: 'Toshkent', city: 'Chilonzor', address: 'Manzil 1' }),
    dbPoint({ id: 2, courier: 'UzPost', state: 'Samarqand', city: 'Samarqand', address: 'Manzil 2' })
  ];
  m.confirm.mockResolvedValue(true);
});

describe('api: RPC results → Uzbek errors', () => {
  test('save sends only the given fields to admin_save_shipping_rate and maps the row', async () => {
    m.rpc.mockResolvedValue({ data: { result: 'ok', rate: dbRate({ id: 'r9', courier: 'BTS', state: 'X', first_kg: 1000, additional_kg: 0 }) }, error: null });
    expect(await shippingRatesAPI.update('r9', { firstKg: '1000' })).toMatchObject({ id: 'r9', firstKg: 1000, additionalKg: 0 });
    expect(m.rpc).toHaveBeenCalledWith('admin_save_shipping_rate', { p_id: 'r9', p_data: { firstKg: '1000' } });
  });
  test.each([
    [{ result: 'invalid', errors: ['firstKg'] }, 'invalid', /birinchi kg narxi/],
    [{ result: 'duplicate', courier: 'UzPost', state: 'Toshkent' }, 'duplicate', /UzPost — Toshkent: bu kuryer va viloyat uchun narx allaqachon bor/],
    [{ result: 'forbidden' }, 'forbidden', /Ruxsat yo'q/],
    [{ result: 'not_found' }, 'not_found', /topilmadi/]
  ])('%j → %s', async (data, code, msg) => {
    m.rpc.mockResolvedValue({ data, error: null });
    const err = await shippingRatesAPI.create({ courier: 'UzPost', state: 'Toshkent', firstKg: '-1' }).catch(e => e);
    expect(err.code).toBe(code);
    expect(err.message).toMatch(msg);
  });
  test('missing migration is named', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    await expect(pickupPointsAPI.delete('p1')).rejects.toMatchObject({ code: 'migration_required' });
  });
  test('pickup point save keeps hasRate', async () => {
    m.rpc.mockResolvedValue({ data: { result: 'ok', hasRate: false, point: dbPoint({ id: 3, courier: 'UzPost', state: 'Narigi', city: 'C', address: 'A' }) }, error: null });
    expect(await pickupPointsAPI.create({ courierService: 'UzPost', name: 'ignored' })).toMatchObject({ id: 3, courierService: 'UzPost', hasRate: false });
    expect(m.rpc).toHaveBeenCalledWith('admin_save_pickup_point', { p_id: null, p_data: { courierService: 'UzPost' } });
  });
});

const renderBoth = async (ui) => {
  await act(async () => {
    render(<ShippingRatesProvider admin><PickupPointsProvider admin>{ui}</PickupPointsProvider></ShippingRatesProvider>);
  });
};
const input = (ph) => screen.getByPlaceholderText(ph);

describe('«Yetkazib berish narxlari»', () => {
  test('several regions: a failed one stays in the form, the saved ones stay in the list (no overwrite)', async () => {
    m.rpc.mockImplementation(async (fn, { p_data }) => (
      p_data.state === 'Buxoro'
        ? { data: { result: 'duplicate', courier: 'BTS', state: 'Buxoro' }, error: null }
        : { data: { result: 'ok', rate: dbRate({ id: `n-${p_data.state}`, courier: 'BTS', state: p_data.state, first_kg: Number(p_data.firstKg) }) }, error: null }
    ));
    await renderBoth(<ShippingRatesContent />);
    fireEvent.click(screen.getAllByRole('button').find(b => /qo'shish/i.test(b.textContent)));
    const form = document.querySelector('form');
    const fields = form.querySelectorAll('input');
    fireEvent.change(fields[0], { target: { value: 'BTS' } });
    fireEvent.change(fields[1], { target: { value: 'Andijon, Buxoro, Navoiy' } });
    fireEvent.change(form.querySelectorAll('input[type="number"]')[0], { target: { value: '25000' } });
    await act(async () => { fireEvent.submit(form); });
    expect(m.rpc.mock.calls.map(c => c[1].p_data.state)).toEqual(['Andijon', 'Buxoro', 'Navoiy']);
    expect(m.rpc.mock.calls[0][1].p_data).toMatchObject({ courier: 'BTS', firstKg: '25000', additionalKg: '0' });
    expect(m.toast.success).toHaveBeenCalledWith("Narx qo'shildi: Andijon, Navoiy");
    expect(m.toast.error.mock.calls[0][0]).toMatch(/Buxoro — BTS — Buxoro: bu kuryer va viloyat uchun narx allaqachon bor/);
    expect(document.querySelector('form').querySelectorAll('input')[1].value).toBe('Buxoro');
    // both saved regions are in the list (the old code kept only the last one)
    fireEvent.click(screen.getByText('BTS'));
    await waitFor(() => { expect(screen.getByText('Andijon')).toBeTruthy(); expect(screen.getByText('Navoiy')).toBeTruthy(); });
  });

  test('delete warns about active points left without a price', async () => {
    m.rpc.mockResolvedValue({ data: { result: 'ok', pointsWithoutRate: 1 }, error: null });
    await renderBoth(<ShippingRatesContent />);
    fireEvent.click(screen.getByText('UzPost'));
    const del = await screen.findByTitle(/o'chirish/i).catch(() => null) || [...document.querySelectorAll('button')].find(b => b.querySelector('svg') && b.style.color.includes('danger'));
    await act(async () => { fireEvent.click(del); });
    expect(m.confirm.mock.calls[0][0].message).toMatch(/UzPost — Toshkent narxi o'chiriladi\. Bu viloyatda 1 ta faol punkt bor: narx bo'lmasa, ularga buyurtma berib bo'lmaydi/);
    expect(m.rpc).toHaveBeenCalledWith('admin_delete_shipping_rate', { p_id: 'r1' });
    expect(m.toast.warning).toHaveBeenCalledWith("1 ta faol punkt narxsiz qoldi — ularga buyurtma berib bo'lmaydi.");
  });
});

describe('«Olib ketish punktlari»', () => {
  const openAll = async () => {
    for (const t of ['UzPost', 'Samarqand']) fireEvent.click(screen.getAllByText(t)[0]);
    fireEvent.click(screen.getAllByText('Samarqand').pop());
  };

  test('phone is optional (no name field: production has no such column); a point without a price gets a warning', async () => {
    m.rpc.mockResolvedValue({ data: { result: 'ok', hasRate: false, point: dbPoint({ id: 3, courier: 'UzPost', state: 'Navoiy', city: 'Navoiy', address: 'A 1' }) }, error: null });
    await renderBoth(<PickupPointsContent />);
    fireEvent.click(screen.getAllByRole('button').find(b => /qo'shish/i.test(b.textContent)));
    const form = document.querySelector('form');
    expect(screen.queryByText('Punkt nomi *')).toBeNull();
    const [courier, state, city] = form.querySelectorAll('input');
    fireEvent.change(courier, { target: { value: 'UzPost' } });
    fireEvent.change(state, { target: { value: 'Navoiy' } });
    fireEvent.change(city, { target: { value: 'Navoiy' } });
    fireEvent.change(form.querySelector('textarea') || form.querySelectorAll('input')[6], { target: { value: 'A 1' } });
    await act(async () => { fireEvent.submit(form); });
    expect(m.rpc).toHaveBeenCalledWith('admin_save_pickup_point', expect.objectContaining({ p_id: null, p_data: expect.objectContaining({ courierService: 'UzPost', state: 'Navoiy', city: 'Navoiy', address: 'A 1', active: true }) }));
    expect(m.toast.warning.mock.calls[0][0]).toMatch(/UzPost — Navoiy: bu kuryer va viloyat uchun yetkazib berish narxi yo'q/);
  });

  test('a point without a price is marked «Narx yo\'q»; toggle and copy failures are shown, not swallowed', async () => {
    m.rpc.mockResolvedValue({ data: { result: 'forbidden' }, error: null });
    await renderBoth(<PickupPointsContent />);
    await openAll();
    expect(await screen.findByText("Narx yo'q")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText("O'chirish")); });
    expect(m.rpc).toHaveBeenCalledWith('admin_save_pickup_point', { p_id: 2, p_data: { active: false } });
    expect(m.toast.error).toHaveBeenCalledWith("Holat o'zgartirilmadi. Ruxsat yo'q: administrator sifatida qayta kiring.");
    await act(async () => { fireEvent.click(screen.getByTitle('Nusxa olish')); });
    expect(m.rpc.mock.calls[1][1].p_data).toMatchObject({ courierService: 'UzPost', state: 'Samarqand', city: 'Samarqand', address: 'Manzil 2', active: true });
    expect(m.rpc.mock.calls[1][1].p_data).not.toHaveProperty('name');
    expect(m.toast.error.mock.calls[1][0]).toMatch(/^Nusxa qo'shilmadi\./);
  });
});


test('checkout delivery providers read public routes and preserve numeric pickup IDs', async () => {
  const point = { id: 451, courierService: 'UzPost', state: 'Toshkent', city: 'Chilonzor' };
  const rate = { id: 'public-rate', courier: 'UzPost', state: 'Toshkent', firstKg: 15000 };
  const fetchPublic = vi.fn(async path => Response.json(
    path === '/api/delivery/points' ? { points: [point] } : { rates: [rate] }));
  vi.stubGlobal('fetch', fetchPublic);
  let points, rates;
  function Probe() {
    points = useContext(PickupPointsContext);
    rates = useContext(ShippingRatesContext);
    return null;
  }
  try {
    render(<PickupPointsProvider><ShippingRatesProvider><Probe /></ShippingRatesProvider></PickupPointsProvider>);
    await waitFor(() => {
      expect(points.getPickupPointsByCourierStateCity('UzPost', 'Toshkent', 'Chilonzor')).toEqual([{ ...point, active: true }]);
      expect(rates.shippingRates).toEqual([rate]);
    });
    expect(fetchPublic.mock.calls.map(([path]) => path).sort()).toEqual(['/api/delivery/points', '/api/delivery/rates']);
  } finally {
    vi.unstubAllGlobals();
  }
});
