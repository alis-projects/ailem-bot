// productsAPI → admin product RPCs (add-product-admin-rpcs.sql): result mapping
import { beforeEach, expect, test, vi } from 'vitest';
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../lib/supabase', () => {
  const q = { select: () => q, eq: () => q, then: (res) => res({ data: [], error: null }) };
  return { supabase: { rpc: (...a) => m.rpc(...a), from: () => q } };
});
import { productsAPI } from '../services/api';
beforeEach(() => m.rpc.mockReset());

test('new app before the migration: clear message, nothing saved', async () => {
  m.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.admin_save_product' } });
  await expect(productsAPI.update('p1', { price: 1 })).rejects.toMatchObject({ code: 'migration_required' });
  await expect(productsAPI.delete('p1')).rejects.toMatchObject({ code: 'migration_required' });
});
test('stale → product_stale; update sends only db fields + expected updated_at', async () => {
  m.rpc.mockResolvedValue({ data: { result: 'stale' }, error: null });
  await expect(productsAPI.update('p1', { price: 1, image: 'https://x/a.jpg' }, { expectedUpdatedAt: 'T1' })).rejects.toMatchObject({ code: 'product_stale' });
  expect(m.rpc).toHaveBeenCalledWith('admin_save_product', { p_id: 'p1', p_data: { price: 1, image: 'https://x/a.jpg' }, p_expected_updated_at: 'T1', p_meta: {} });
});
test('reserved variant / duplicate SKU errors keep their Uzbek messages', async () => {
  m.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'reserved_variant_changed', details: JSON.stringify([{ color: 'Oq', size: '1', order: 'ORD-1' }]) } });
  await expect(productsAPI.update('p1', { variants: [] })).rejects.toMatchObject({ code: 'reserved_variant_changed' });
});
test('create sends no rating / review_count and passes the copy source', async () => {
  m.rpc.mockResolvedValue({ data: { result: 'ok', product: { id: 'n1', name: 'X', category_name: 'C' } }, error: null });
  await productsAPI.create({ name: 'X', price: 1, category: 'C', image: 'a.jpg' }, { meta: { copied_from_id: 'p1' } });
  const [, args] = m.rpc.mock.calls[0];
  expect(args.p_data).not.toHaveProperty('rating');
  expect(args.p_data).not.toHaveProperty('review_count');
  expect(args.p_meta).toEqual({ copied_from_id: 'p1' });
});
test('delete not found → product_not_deleted (as before)', async () => {
  m.rpc.mockResolvedValue({ data: { result: 'not_found' }, error: null });
  await expect(productsAPI.delete('p1')).rejects.toMatchObject({ code: 'product_not_deleted' });
});
