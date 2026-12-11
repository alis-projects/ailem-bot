// Product actions in «Audit tarixi»: an entry only after a confirmed change,
// with what changed before/after. Who/when are stamped by the database trigger
// (audit_logs_stamp) from the verified session — not tested here (see the
// local-stand check in the PR).
import React, { useContext } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  products: [],
  api: {},
  log: null,
  getDeletedProductSnapshot: vi.fn(),
  cleanupUnusedImages: vi.fn()
}));
vi.mock('../lib/supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ abortSignal: () => ({
      maybeSingle: async () => ({ data: { user_id: 'admin-1' }, error: null })
    }) }) }) }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: { user: { id: 'admin-1' } } } }),
      onAuthStateChange: cb => {
        queueMicrotask(() => cb('INITIAL_SESSION', { user: { id: 'admin-1' } }));
        return { data: { subscription: { unsubscribe: () => {} } } };
      }
    }
  }
}));
vi.mock('../services/api', async (importOriginal) => ({
  categoriesAPI: {},
  reviewsAPI: {},
  productsAPI: new Proxy({}, { get: (_, k) => (...args) => m.api[k](...args) }),
  essentialDataAPI: { getAll: () => Promise.resolve({ products: m.products, categories: [], reviews: [] }) },
  ordersAPI: { getAll: () => Promise.resolve([]) },
  usersAPI: { getAll: () => Promise.resolve([]) },
  pickupPointsAPI: { getAllIncludingInactive: () => Promise.resolve([]) },
  shippingRatesAPI: { getAll: () => Promise.resolve([]) },
  isDefinitiveError: (await importOriginal()).isDefinitiveError
}));
vi.mock('../services/auditLog', async (importOriginal) => ({
  ...(await importOriginal()),
  logAuditAction: (...args) => m.log(...args),
  auditLogsAPI: { getDeletedProductSnapshot: m.getDeletedProductSnapshot }
}));

vi.mock('../utils/storageCleanup', () => ({
  cleanupUnusedImage: vi.fn(),
  cleanupUnusedImages: m.cleanupUnusedImages
}));

import { AdminContext } from '../context/AdminContext';
import AdminLayout from '../../app/admin/layout';
import { AUDIT_ACTIONS } from '../services/auditLog';
import { productChanges, productSnapshot } from '../utils/productAudit';

// Database-shaped rows as the API returns them (plus the app's camelCase copies)
const row = (over = {}) => {
  const r = {
    id: 'p1', name: 'Choyshab', description: '<p>Paxta</p>', price: 100000, original_price: 120000,
    category_name: 'Choyshablar', image: 'a.jpg', images: ['a.jpg', 'b.jpg'], stock: 5, weight: 1.2,
    badge: null, material: 'Paxta', colors: ['Oq'], sizes: ['Katta'], tags: ['choyshab'],
    variants: [{ variant_id: 'v1', color: 'Oq', size: 'Katta', stock: 5, price: 0, barcode: '111', volume_pricing: null }],
    volume_pricing: [{ min_qty: 5, max_qty: null, price: 90000 }], barcode: '4700', uzum_url: null,
    a_plus_content: null, visible: true, updated_at: 'T1', ...over
  };
  return { ...r, category: r.category_name, originalPrice: r.original_price, uzumUrl: r.uzum_url, aPlusContent: r.a_plus_content };
};
// What the admin catalog holds: get_essential_data(lightweight) without description/images/A+
const light = (r) => { const { description, images, a_plus_content, aPlusContent, ...rest } = r; return rest; };

let ctx;
function Probe() { ctx = useContext(AdminContext); return null; }
async function setup() {
  render(<AdminLayout><Probe /></AdminLayout>);
  await waitFor(() => expect(ctx.products.length).toBe(m.products.length));
}
const entries = () => m.log.mock.calls.map(c => c[0]);

beforeEach(() => {
  m.products = [light(row())];
  m.log = vi.fn().mockResolvedValue(undefined);
  m.getDeletedProductSnapshot.mockReset().mockResolvedValue(null);
  m.cleanupUnusedImages.mockReset().mockResolvedValue([]);
  m.api = {
    create: vi.fn(async (p) => row({ id: 'p2', name: p.name, stock: p.stock, barcode: p.barcode ?? null })),
    update: vi.fn(),
    delete: vi.fn().mockResolvedValue(undefined),
    getById: vi.fn(async () => row()),
    toggleVisibility: vi.fn(async (id, visible) => row({ visible }))
  };
});

// Since add-product-admin-rpcs.sql the DATABASE writes the journal row in
// the same transaction as the change (checked on the stand, see the PR).
// The app must not send a second, separate entry for product actions.
describe('product actions are journalled by the database, not by the app', () => {
  test('create / copy / update / delete / hide send no client journal entry', async () => {
    await setup();
    m.api.update.mockImplementation(async () => row({ price: 110000 }));
    await act(async () => { await ctx.addProduct({ name: 'Sochiq', stock: 0 }); });
    await act(async () => { await ctx.addProduct({ name: 'Nusxa' }, { copyOf: { id: 'p1', name: 'Choyshab' } }); });
    await act(async () => { await ctx.updateProduct('p1', { price: 110000 }, { before: row() }); });
    await act(async () => { await ctx.toggleProductVisibility('p1', false); });
    await act(async () => { await ctx.deleteProduct('p1'); });
    expect(m.log).not.toHaveBeenCalled();
  });
  test('a copy passes its source to the database journal (product.copy)', async () => {
    await setup();
    await act(async () => { await ctx.addProduct({ name: 'Nusxa' }, { copyOf: { id: 'p1', name: 'Choyshab' } }); });
    expect(m.api.create).toHaveBeenCalledWith({ name: 'Nusxa' }, { meta: { copied_from_id: 'p1', copied_from_name: 'Choyshab' } });
    await act(async () => { await ctx.addProduct({ name: 'Yangi' }); });
    expect(m.api.create).toHaveBeenLastCalledWith({ name: 'Yangi' }, { meta: {} });
  });
  test('a refused change throws and leaves the catalog as it was', async () => {
    await setup();
    m.api.update.mockRejectedValue(Object.assign(new Error('stale'), { code: 'product_stale' }));
    await expect(ctx.updateProduct('p1', { price: 1 })).rejects.toMatchObject({ code: 'product_stale' });
    expect(ctx.products[0].price).toBe(100000);
  });
});

describe('product image cleanup', () => {
  test('waits for delete confirmation and uses all image fields from the deleted row', async () => {
    await setup();
    let confirmDelete;
    m.api.delete.mockImplementationOnce(() => new Promise(resolve => { confirmDelete = resolve; }));
    m.getDeletedProductSnapshot.mockResolvedValueOnce(row({
      image: 'cover.jpg',
      images: ['gallery.jpg'],
      variants: [{ image: 'variant.jpg' }, {}],
      a_plus_content: JSON.stringify({
        modules: [
          { type: 'hero', image: 'hero.jpg' },
          { type: 'image_text', image: 'image-text.jpg' },
          { type: 'gallery', images: ['aplus-gallery.jpg'] },
          { type: 'image_sequence', images: ['sequence-1.jpg', 'sequence-2.jpg'] },
          { type: 'video', url: 'https://example.test/video' }
        ]
      })
    }));

    const deletion = ctx.deleteProduct('p1');
    expect(m.getDeletedProductSnapshot).not.toHaveBeenCalled();
    expect(m.cleanupUnusedImages).not.toHaveBeenCalled();
    expect(ctx.products).toHaveLength(1);

    await act(async () => { confirmDelete(); await deletion; });
    expect(ctx.products).toHaveLength(0);
    expect(m.getDeletedProductSnapshot).toHaveBeenCalledExactlyOnceWith('p1');
    expect(m.cleanupUnusedImages).toHaveBeenCalledExactlyOnceWith([
      'cover.jpg', 'gallery.jpg', 'variant.jpg', 'hero.jpg', 'image-text.jpg',
      'aplus-gallery.jpg', 'sequence-1.jpg', 'sequence-2.jpg'
    ]);
  });

  test('does not clean up if the delete was refused or its result was not confirmed', async () => {
    await setup();
    m.api.delete.mockRejectedValueOnce(new Error('deletion unconfirmed'));

    await expect(ctx.deleteProduct('p1')).rejects.toThrow('deletion unconfirmed');

    expect(ctx.products).toHaveLength(1);
    expect(m.getDeletedProductSnapshot).not.toHaveBeenCalled();
    expect(m.cleanupUnusedImages).not.toHaveBeenCalled();
  });

  test('a failed snapshot read cannot undo a committed product delete', async () => {
    await setup();
    m.getDeletedProductSnapshot.mockRejectedValueOnce(new Error('audit read failed'));

    await act(async () => { await ctx.deleteProduct('p1'); });

    expect(ctx.products).toHaveLength(0);
    expect(m.cleanupUnusedImages).not.toHaveBeenCalled();
  });
});

describe('productChanges', () => {
  test('a field missing on one side (lightweight catalog row) is not reported as a change', () => {
    expect(productChanges(light(row()), row()).fields).toEqual([]);
  });
  test('jsonb key order and numeric strings do not count as changes', () => {
    const a = row({ price: '100000.00', volume_pricing: [{ price: 90000, max_qty: null, min_qty: 5 }] });
    expect(productChanges(a, row()).fields).toEqual([]);
  });
});
