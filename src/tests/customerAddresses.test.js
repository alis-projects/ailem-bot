// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { GET, POST } from '../../app/api/me/addresses/route';
import { DELETE, PATCH } from '../../app/api/me/addresses/[id]/route';
import { getSessionUser } from '../lib/customerSession';
import { createServerSupabaseClient } from '../lib/supabase-server';

vi.mock('../lib/customerSession', () => ({ getSessionUser: vi.fn() }));
vi.mock('../lib/supabase-server', () => ({ createServerSupabaseClient: vi.fn() }));

const owner = 'c2d8994f-1b66-4557-8a4f-7b00427859f5';
const stranger = '2375ddfa-9960-4177-9fd2-6a04ed003dc9';
const id = 'a397cd64-fb3c-4ad3-8d79-a8d4740862ae';
const foreignId = 'a4bf3a01-d0d3-4b19-970a-998ad4f11305';
const fields = { label: 'Uy', address: 'Toshkent, 19-mavze, 44-uy', district: 'Yunusobod' };
const context = (addressId = id) => ({ params: Promise.resolve({ id: addressId }) });
const request = (method, fields) => new Request('http://localhost/api/me/addresses', {
  method,
  headers: { 'content-type': 'application/json', authorization: 'Bearer session-fixture' },
  body: fields && JSON.stringify(fields),
});

function database(rows = []) {
  const fetch = vi.fn(async (input, init) => {
    const url = new URL(input);
    const user = url.searchParams.get('user_id');
    const rowId = url.searchParams.get('id');
    const project = ({ id, label, address, district }) => ({ id, label, address, district });
    expect(url.pathname).toBe('/rest/v1/customer_addresses');
    if (init.method === 'POST') {
      const incoming = JSON.parse(init.body);
      expect(url.searchParams.get('on_conflict')).toBe('user_id,id');
      expect(init.headers.get('Prefer')).toContain('resolution=ignore-duplicates');
      expect(incoming.user_id).toBe(owner);
      if (rows.some(row => row.id === incoming.id && row.user_id === incoming.user_id)) return Response.json([]);
      if (rows.filter(row => row.user_id === incoming.user_id).length >= 20) {
        return Response.json({ code: '23514', message: 'customer_address_limit' }, { status: 400 });
      }
      rows.push(incoming);
      return Response.json([project(incoming)]);
    }
    expect(user).toBe(`eq.${owner}`);
    const matching = rows.filter(row => user === `eq.${row.user_id}` && (!rowId || `eq.${row.id}` === rowId));
    if (init.method === 'PATCH') {
      for (const row of matching) Object.assign(row, JSON.parse(init.body));
      if (matching.length === 0) return Response.json({ code: 'PGRST116', details: 'The result contains 0 rows' }, { status: 406 });
      return Response.json(project(matching[0]));
    }
    if (init.method === 'DELETE') {
      for (const row of matching) rows.splice(rows.indexOf(row), 1);
      return new Response(null, { status: 204 });
    }
    return Response.json(matching.map(project));
  });
  createServerSupabaseClient.mockReturnValue(createClient('https://addresses.test', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch },
  }));
  return fetch;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:55721');
  vi.stubEnv('AILEM_STAGING_ADDRESSES', '1');
  getSessionUser.mockResolvedValue({ id: owner });
});

afterEach(() => vi.unstubAllEnvs());

test('disabled addresses return 404 before querying the database', async () => {
  const fetch = database();
  vi.stubEnv('AILEM_STAGING_ADDRESSES', '0');
  expect((await GET(request('GET'))).status).toBe(404);
  vi.stubEnv('AILEM_STAGING_ADDRESSES', '1');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://remote.example.invalid');
  expect((await POST(request('POST', { id, ...fields }))).status).toBe(404);
  expect(getSessionUser).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test('the address limit does not turn an identical retry into a conflict', async () => {
  const rows = [
    { user_id: owner, id, ...fields },
    ...Array.from({ length: 19 }, (_, i) => ({ user_id: owner, id: `fixture-${i}`, ...fields }))
  ];
  database(rows);
  expect((await POST(request('POST', { id, ...fields }))).status).toBe(200);
  const limit = await POST(request('POST', { id: foreignId, ...fields }));
  expect(limit.status).toBe(409);
  expect(await limit.json()).toEqual({ error: 'ADDRESS_LIMIT_REACHED' });
});

test('addresses require a session and reject unsupported districts before querying the database', async () => {
  const fetch = database();
  getSessionUser.mockResolvedValueOnce(null);
  const unauthorized = await GET(request('GET'));
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers.get('Cache-Control')).toBe('no-store');
  const invalid = await POST(request('POST', { id, ...fields, district: 'Samarqand' }));
  expect(invalid.status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});

test('address creation is replayable and trims the address without taking an owner from the body', async () => {
  const rows = [];
  database(rows);
  const draft = { id, ...fields, label: '  Uy  ', user_id: stranger };
  const created = await POST(request('POST', draft));
  expect(created.status).toBe(201);
  expect(await created.json()).toEqual({ address: { id, ...fields } });
  const replayed = await POST(request('POST', draft));
  expect(replayed.status).toBe(200);
  expect(await replayed.json()).toEqual({ address: { id, ...fields } });
  expect(rows).toEqual([{ user_id: owner, id, ...fields }]);
  expect((await POST(request('POST', { ...draft, label: 'Ish' }))).status).toBe(409);
});

test('list, edit and delete are scoped to the signed-in customer', async () => {
  const rows = [{ user_id: owner, id, ...fields }, { user_id: stranger, id: foreignId, ...fields }];
  database(rows);
  const list = await GET(request('GET'));
  expect(await list.json()).toEqual({ addresses: [{ id, ...fields }] });
  expect(list.headers.get('Cache-Control')).toBe('no-store');
  expect((await PATCH(request('PATCH', { ...fields, label: 'Ish' }), context(foreignId))).status).toBe(404);
  const updated = await PATCH(request('PATCH', { ...fields, label: 'Ish', district: null }), context());
  expect(await updated.json()).toEqual({ address: { id, ...fields, label: 'Ish', district: null } });
  expect((await DELETE(request('DELETE'), context(foreignId))).status).toBe(200);
  expect((await DELETE(request('DELETE'), context())).status).toBe(200);
  expect((await DELETE(request('DELETE'), context())).status).toBe(200);
  expect(rows).toEqual([{ user_id: stranger, id: foreignId, ...fields }]);
});
