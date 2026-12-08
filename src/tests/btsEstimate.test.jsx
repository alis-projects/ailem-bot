// BTS delivery estimate (docs.bts.uz order-calculator) — all BTS responses are mocked.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createBtsClient, btsConfig, BtsUnavailable } from '../lib/btsClient';

const CONFIG = btsConfig({ BTS_API_URL: 'https://bts.test:28345/', BTS_LOGIN: 'shop', BTS_PASSWORD: 'secret', BTS_SENDER_CITY_CODE: '7001', BTS_PARCEL_CM: '40x30x15' });
const ok = (data, status = 200) => ({ status, json: async () => ({ status: status < 400, status_code: status, data }) });
const LOGIN = ok({ access_token: 'acc-1', refresh_token: 'ref-1' });
const CALC = ok({ branch_to_branch: { available: true, price: 76000, reason: null }, branch_to_courier: { available: true, price: 83000 }, courier_to_branch: { available: true, price: 108000 }, courier_to_courier: { available: true, price: 138000 } });

function fakeFetch(handlers) {
  const calls = [];
  const fn = vi.fn(async (url, init) => {
    const path = url.replace('https://bts.test:28345', '');
    calls.push({ path, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const h = handlers[path];
    const res = typeof h === 'function' ? h(calls.length, init) : h;
    if (res instanceof Error) throw res;
    if (!res) return { status: 404, json: async () => ({ status: false }) };
    return res;
  });
  fn.calls = calls;
  return fn;
}

describe('btsClient', () => {
  test('login once, token reused; calculator request as documented; branch / courier prices', async () => {
    const f = fakeFetch({ '/auth/login': LOGIN, '/v1/order-calculate/index': CALC });
    const c = createBtsClient({ config: CONFIG, fetchImpl: f });
    expect(await c.estimate({ receiverCityCode: '1001', weightKg: 2.5 })).toEqual({ branch: 76000, courier: 83000 });
    await c.estimate({ receiverCityCode: '1001', weightKg: 1 });
    expect(f.calls.map(x => x.path)).toEqual(['/auth/login', '/v1/order-calculate/index', '/v1/order-calculate/index']);
    expect(f.calls[0].body).toEqual({ login: 'shop', password: 'secret' });
    const calc = f.calls[1];
    expect(calc.method).toBe('POST');
    expect(calc.headers).toMatchObject({ Authorization: 'Bearer acc-1', Accept: 'application/json', 'Content-Type': 'application/json', language: 'uz' });
    expect(calc.body).toEqual({ senderCityCode: '7001', receiverCityCode: '1001', pickup_type: 'branch', dropoff_type: 'branch', is_multiple_cost: 1, weight: 2.5, volume: { x: 40, y: 30, z: 15 } });
  });

  test('token expired (401) → refresh, then the call is repeated once', async () => {
    let calcN = 0;
    const f = fakeFetch({
      '/auth/login': LOGIN,
      '/auth/refresh': ok({ access_token: 'acc-2', refresh_token: 'ref-2' }),
      '/v1/order-calculate/index': () => (++calcN === 1 ? { status: 401, json: async () => ({ status: 401 }) } : CALC)
    });
    const c = createBtsClient({ config: CONFIG, fetchImpl: f });
    expect((await c.estimate({ receiverCityCode: '1001', weightKg: 1 })).branch).toBe(76000);
    expect(f.calls.map(x => x.path)).toEqual(['/auth/login', '/v1/order-calculate/index', '/auth/refresh', '/v1/order-calculate/index']);
    expect(f.calls[2].body).toEqual({ refresh_token: 'ref-1' });
    expect(f.calls[3].headers.Authorization).toBe('Bearer acc-2');
  });

  test.each([
    ['not configured', { config: btsConfig({}) }, {}, 'not_configured'],
    ['wrong login', {}, { '/auth/login': { status: 401, json: async () => ({ message: 'Incorrect login or password.', status: 401 }) } }, 'auth'],
    ['network down', {}, { '/auth/login': new TypeError('fetch failed') }, 'network'],
    ['validation error', {}, { '/auth/login': LOGIN, '/v1/order-calculate/index': { status: 422, json: async () => ({ status: false, errors: { senderCityCode: ['…'] } }) } }, 'rejected'],
    ['route not available', {}, { '/auth/login': LOGIN, '/v1/order-calculate/index': ok({ branch_to_branch: { available: false, price: null, reason: 'x' }, branch_to_courier: { available: false } }) }, 'no_price'],
    ['price 0', {}, { '/auth/login': LOGIN, '/v1/order-calculate/index': ok({ branch_to_branch: { available: true, price: 0 }, branch_to_courier: { available: true, price: 0 } }) }, 'no_price'],
    ['server error', {}, { '/auth/login': LOGIN, '/v1/order-calculate/index': { status: 500, json: async () => { throw new Error('html'); } } }, 'bad_response']
  ])('%s → BtsUnavailable(%s), never a 0 price', async (_name, opts, handlers, reason) => {
    const f = fakeFetch(handlers);
    const c = createBtsClient({ config: CONFIG, fetchImpl: f, ...opts });
    const err = await c.estimate({ receiverCityCode: '1001', weightKg: 1 }).catch(e => e);
    expect(err).toBeInstanceOf(BtsUnavailable);
    expect(err.reason).toBe(reason);
    if (reason === 'not_configured') expect(f).not.toHaveBeenCalled();
  });

  test('directory: regions and cities (city code = receiverCityCode)', async () => {
    const f = fakeFetch({
      '/auth/login': LOGIN,
      '/v1/directory/regions?per-page=100': ok({ items: [{ code: '70', name: 'Toshkent shahri' }, { code: '10', name: 'Samarqand viloyati' }] }),
      '/v1/directory/cities?regionCode=10&per-page=500': ok({ items: [{ code: '1001', name: 'Samarqand', office_exists: true }] })
    });
    const c = createBtsClient({ config: CONFIG, fetchImpl: f });
    expect(await c.regions()).toEqual([{ code: '70', name: 'Toshkent shahri' }, { code: '10', name: 'Samarqand viloyati' }]);
    expect(await c.cities('10')).toEqual([{ code: '1001', name: 'Samarqand', hasOffice: true }]);
  });

  test('secrets come only from the environment', () => {
    expect(btsConfig({ BTS_API_URL: 'x' }).configured).toBe(false);
    expect(CONFIG).toMatchObject({ baseUrl: 'https://bts.test:28345', senderCityCode: '7001', configured: true });
  });
});

// ---- checkout block
import BtsEstimate from '../components/checkout/BtsEstimate';

const respond = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
function checkoutFetch({ estimate }) {
  return vi.fn((url, init) => {
    if (url === '/api/delivery/bts' && !init?.method) return respond({ regions: [{ code: '10', name: 'Samarqand viloyati' }] });
    if (url.startsWith('/api/delivery/bts?regionCode=10')) return respond({ cities: [{ code: '1001', name: 'Samarqand', hasOffice: true }] });
    if (url === '/api/delivery/bts' && init?.method === 'POST') return estimate();
    return respond({}, 404);
  });
}
async function pick(placeholder, option) {
  await act(async () => { fireEvent.click(screen.getByText(placeholder)); });
  await act(async () => { fireEvent.click(screen.getAllByText(option).pop()); });
}
const cart = [{ id: 'a14b1f49-dcdf-4061-b73f-efd0beddc017', quantity: 2 }];

describe('checkout: BTS estimate block', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  test('shows the estimate as approximate and paid on receipt', async () => {
    const f = checkoutFetch({ estimate: () => respond({ estimate: { branch: 76000, courier: 83000, weightKg: 1, currency: 'UZS', approximate: true } }) });
    const onCity = vi.fn();
    await act(async () => { render(<BtsEstimate cartItems={cart} onCityChange={onCity} fetchImpl={f} />); });
    await pick('-- Viloyatni tanlang --', 'Samarqand viloyati');
    await pick('-- Shaharni tanlang --', 'Samarqand');
    const box = document.querySelector('[data-bts-estimate="ok"]');
    expect(box.textContent).toMatch(/Taxminiy narx \(BTS filialigacha\): ~76\s?000/);
    expect(box.textContent).toMatch(/kuryer bilan\): ~83\s?000/);
    expect(box.textContent).toMatch(/taxminiy narx: buyurtma summasiga kiritilmagan, BTS'ga qabul qilishda to'lanadi/);
    expect(onCity).toHaveBeenLastCalledWith({ regionName: 'Samarqand viloyati', cityName: 'Samarqand', cityCode: '1001' });
    const post = f.mock.calls.find(c => c[1]?.method === 'POST');
    expect(JSON.parse(post[1].body)).toEqual({ items: [{ productId: cart[0].id, color: null, size: null, quantity: 2 }], receiverCityCode: '1001' });
  });
  test('BTS unavailable → message, no price, no 0, no «Bepul»', async () => {
    const f = checkoutFetch({ estimate: () => respond({ error: 'BTS_UNAVAILABLE' }, 503) });
    await act(async () => { render(<BtsEstimate cartItems={cart} fetchImpl={f} />); });
    await pick('-- Viloyatni tanlang --', 'Samarqand viloyati');
    await pick('-- Shaharni tanlang --', 'Samarqand');
    expect(document.querySelector('[data-bts-estimate="unavailable"]').textContent).toBe("BTS narxini hozir hisoblab bo'lmadi. Yetkazib berish narxi qabul qilishda to'lanadi");
    expect(document.body.textContent).not.toMatch(/\b0 so'm|Bepul/);
  });
  test('directory down → the same message straight away', async () => {
    const f = vi.fn(() => respond({ error: 'BTS_UNAVAILABLE' }, 503));
    await act(async () => { render(<BtsEstimate cartItems={cart} fetchImpl={f} />); });
    expect(document.querySelector('[data-bts-estimate="unavailable"]')).toBeTruthy();
  });
});

test('concurrent first requests share one login', async () => {
  const f = fakeFetch({ '/auth/login': LOGIN, '/v1/order-calculate/index': CALC });
  const c = createBtsClient({ config: CONFIG, fetchImpl: f });
  await Promise.all([c.estimate({ receiverCityCode: '1001', weightKg: 1 }), c.estimate({ receiverCityCode: '7001', weightKg: 2 })]);
  expect(f.calls.filter(x => x.path === '/auth/login')).toHaveLength(1);
});

test('directory: branches of a region / city', async () => {
  const f = fakeFetch({
    '/auth/login': LOGIN,
    '/v1/directory/branches?regionCode=70&cityCode=7001&per-page=500': ok({ items: [{ code: '700101', name: 'Chilonzor filiali', regionCode: '70', cityCode: '7001', address: 'X', working_hours: { 1: '09:00-18:00' } }] })
  });
  const c = createBtsClient({ config: CONFIG, fetchImpl: f });
  expect(await c.branches('70', '7001')).toEqual([{ code: '700101', name: 'Chilonzor filiali', cityCode: '7001', address: 'X' }]);
  await expect(c.branches('../x')).rejects.toBeInstanceOf(BtsUnavailable);
});
