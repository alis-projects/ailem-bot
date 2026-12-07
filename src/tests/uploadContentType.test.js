// product-images uploads send a real image type (restrict-product-images-bucket.sql
// refuses an empty Content-Type): when the browser reports none, the extension decides.
import { expect, test, vi } from 'vitest';
const m = vi.hoisted(() => ({ calls: [] }));
vi.mock('../lib/supabase', () => ({
  supabase: { storage: { from: (bucket) => ({
    upload: async (path, file, opts) => { m.calls.push({ bucket, path, type: opts.contentType }); return { data: { path }, error: null }; },
    getPublicUrl: (path) => ({ data: { publicUrl: `https://x/${path}` } })
  }) } }
}));
import { storageAPI } from '../services/api';
import { IMAGE_UPLOAD_RULES } from '../utils/validation';
const file = (name, type, size = 10) => Object.assign(new Blob([new Uint8Array(size)], { type }), { name });

test.each([
  ['photo.HEIC', '', 'image/heic'],
  ['photo.heif', '', 'image/heif'],
  ['a.png', 'image/png', 'image/png'],
  ['icon.svg', '', 'image/svg+xml'],
  ['b.jpg', '', 'image/jpeg']
])('%s (browser type "%s") → %s', async (name, type, expected) => {
  m.calls.length = 0;
  await storageAPI.uploadProductImage(file(name, type));
  expect(m.calls[0]).toMatchObject({ bucket: 'product-images', type: expected });
});

test('every upload path uses a subset of the bucket rules (10 MB, same types)', () => {
  const bucket = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml', 'image/heic', 'image/heif'];
  for (const r of Object.values(IMAGE_UPLOAD_RULES)) {
    expect(r.maxBytes).toBeLessThanOrEqual(10 * 1024 * 1024);
    for (const t of r.types) expect(bucket).toContain(t);
  }
});
