// @vitest-environment node
// Cleanup of the private «review-photos» bucket (Sharhlar audit item 9).
import { beforeEach, describe, expect, test } from 'vitest';
import { cleanupReviewPhotos } from '../lib/reviewPhotoCleanup';

const NOW = new Date('2026-11-30T12:00:00Z');
const ago = (h) => new Date(NOW.getTime() - h * 3600_000).toISOString();

// in-memory review_photos table + storage buckets, with the query shapes the cleanup uses
function fake() {
  const db = { rows: [] };
  const buckets = { 'review-photos': new Map(), 'product-images': new Map() };
  const fail = { list: 0, remove: 0, deleteRows: 0 };
  const calls = { buckets: new Set() };
  const table = () => {
    const f = { op: 'select', filters: [], limit: Infinity };
    const run = () => {
      let rows = db.rows.filter(r => f.filters.every(fn => fn(r)));
      if (f.op === 'delete') {
        if (fail.deleteRows > 0) { fail.deleteRows--; return { data: null, error: { message: 'db down' } }; }
        db.rows = db.rows.filter(r => !rows.includes(r));
        return { data: rows.map(r => ({ object_path: r.object_path })), error: null };
      }
      return { data: rows.slice(0, f.limit).map(r => ({ ...r })), error: null };
    };
    const q = {
      select: () => q, delete: () => { f.op = 'delete'; return q; },
      is: (k, v) => { f.filters.push(r => (r[k] ?? null) === v); return q; },
      lt: (k, v) => { f.filters.push(r => r[k] < v); return q; },
      in: (k, vs) => { f.filters.push(r => vs.includes(r[k])); return q; },
      limit: (n) => { f.limit = n; return q; },
      then: (res, rej) => Promise.resolve(run()).then(res, rej)
    };
    return q;
  };
  const storageFor = (name) => {
    calls.buckets.add(name);
    const files = buckets[name];
    return {
      list: async (prefix) => {
        if (fail.list > 0) { fail.list--; return { data: null, error: { message: 'storage unavailable' } }; }
        const depth = prefix ? prefix.split('/').length : 0;
        const seen = new Map();
        for (const [path, meta] of files) {
          if (prefix && !path.startsWith(prefix + '/')) continue;
          const rest = prefix ? path.slice(prefix.length + 1) : path;
          const [head, ...tail] = rest.split('/');
          if (tail.length) seen.set(head, { name: head, id: null });
          else seen.set(head, { name: head, id: `obj-${path}`, created_at: meta.createdAt });
        }
        void depth;
        return { data: [...seen.values()], error: null };
      },
      remove: async (paths) => {
        if (fail.remove > 0) { fail.remove--; return { data: null, error: { message: 'storage unavailable' } }; }
        for (const p of paths) files.delete(p);
        return { data: [], error: null };
      }
    };
  };
  const supabase = { from: () => table(), storage: { from: (b) => storageFor(b) } };
  return { supabase, db, buckets, fail, calls };
}

let f;
const photo = (id, { user = 'u1', review = null, created = ago(48), file = true } = {}) => {
  const object_path = `${user}/${id}.jpg`;
  f.db.rows.push({ id, user_id: user, review_id: review, object_path, created_at: created });
  if (file) f.buckets['review-photos'].set(object_path, { createdAt: created });
  return object_path;
};

beforeEach(() => {
  f = fake();
  // pictures of products / categories / banners — must never be touched
  f.buckets['product-images'].set('products/p1.jpg', { createdAt: ago(1000) });
  f.buckets['product-images'].set('categories/c1.jpg', { createdAt: ago(1000) });
  f.buckets['product-images'].set('banners/b1.jpg', { createdAt: ago(1000) });
});

test('dry run: counts, changes nothing', async () => {
  photo('deleted-review', { review: null, created: ago(72) });
  photo('pending-review', { review: 'r-pending', created: ago(72) });
  const r = await cleanupReviewPhotos(f.supabase, { now: NOW });
  expect(r).toMatchObject({ apply: false, unattachedRows: 1, rowsDeleted: 0, filesRemoved: 0, orphanFiles: 0 });
  expect(f.db.rows).toHaveLength(2);
  expect(f.buckets['review-photos'].size).toBe(2);
});

describe('apply', () => {
  test('deleted review → row and file removed; review on moderation and published kept; recent upload kept', async () => {
    const del = photo('deleted-review', { review: null, created: ago(72) });
    const pend = photo('pending-review', { review: 'r-pending', created: ago(72) });
    const pub = photo('published', { review: 'r-ok', created: ago(500) });
    const fresh = photo('unfinished-recent', { review: null, created: ago(2) });
    const r = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r).toMatchObject({ unattachedRows: 1, rowsDeleted: 1, filesRemoved: 1, orphanFiles: 0, errors: [] });
    expect(f.buckets['review-photos'].has(del)).toBe(false);
    for (const p of [pend, pub, fresh]) expect(f.buckets['review-photos'].has(p)).toBe(true);
    expect(f.db.rows.map(x => x.id).sort()).toEqual(['published', 'pending-review', 'unfinished-recent'].sort());
  });

  test('unfinished upload older than 24 h → removed; exactly at the edge (23 h) → kept', async () => {
    const old = photo('abandoned', { created: ago(25) });
    const edge = photo('still-filling', { created: ago(23) });
    await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(f.buckets['review-photos'].has(old)).toBe(false);
    expect(f.buckets['review-photos'].has(edge)).toBe(true);
  });

  test('file without any row (old) → removed; recent file without a row (upload in progress) → kept', async () => {
    f.buckets['review-photos'].set('u2/lost.jpg', { createdAt: ago(30) });
    f.buckets['review-photos'].set('u2/uploading.jpg', { createdAt: ago(0.01) });
    const r = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r.orphanFiles).toBe(1);
    expect(f.buckets['review-photos'].has('u2/lost.jpg')).toBe(false);
    expect(f.buckets['review-photos'].has('u2/uploading.jpg')).toBe(true);
  });

  test('photo attached after it was selected is not deleted (row delete re-checks review_id)', async () => {
    photo('late-attach', { created: ago(30) });
    const orig = f.supabase.from;
    let first = true;
    f.supabase.from = (t) => {
      const q = orig(t);
      if (first) { first = false; const then = q.then; q.then = (res, rej) => then((v) => { f.db.rows.find(r => r.id === 'late-attach').review_id = 'r-new'; return res(v); }, rej); }
      return q;
    };
    const r = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r.unattachedRows).toBe(1);
    expect(r.rowsDeleted).toBe(0);
    expect(f.buckets['review-photos'].has('u1/late-attach.jpg')).toBe(true);
  });

  test('storage fails once while removing → the same run removes it from the files-without-row pass', async () => {
    const del = photo('deleted-review', { created: ago(72) });
    f.fail.remove = 1;
    const r = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r.errors.map(e => e.step)).toEqual(['remove_files']);
    expect(r.orphanFiles).toBe(1);
    expect(f.buckets['review-photos'].has(del)).toBe(false);
  });

  test('storage unavailable during the whole run → reported; the next run removes the file', async () => {
    const del = photo('deleted-review', { created: ago(72) });
    f.fail.remove = 2;
    const r1 = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r1.rowsDeleted).toBe(1);
    expect(r1.errors.map(e => e.step)).toContain('remove_files');
    expect(f.buckets['review-photos'].has(del)).toBe(true); // file left without a row
    const r2 = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r2).toMatchObject({ orphanFiles: 1, filesRemoved: 1, errors: [] });
    expect(f.buckets['review-photos'].has(del)).toBe(false);
  });

  test('storage unavailable while listing → nothing else removed, reported; repeat works', async () => {
    f.buckets['review-photos'].set('u2/lost.jpg', { createdAt: ago(30) });
    f.fail.list = 1;
    const r1 = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r1.errors[0].step).toBe('list');
    expect(f.buckets['review-photos'].has('u2/lost.jpg')).toBe(true);
    const r2 = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r2.filesRemoved).toBe(1);
  });

  test('database refuses the row delete → no file removed for those rows', async () => {
    const del = photo('deleted-review', { created: ago(72) });
    f.fail.deleteRows = 1;
    const r = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r.errors.map(e => e.step)).toContain('delete_rows');
    expect(f.buckets['review-photos'].has(del)).toBe(true);
    expect(f.db.rows).toHaveLength(1);
  });

  test('running twice changes nothing the second time', async () => {
    photo('deleted-review', { created: ago(72) });
    await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    const r2 = await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
    expect(r2).toMatchObject({ unattachedRows: 0, rowsDeleted: 0, orphanFiles: 0, filesRemoved: 0 });
  });
});

test('only the «review-photos» bucket is used; product / category / banner pictures untouched', async () => {
  photo('deleted-review', { created: ago(72) });
  await cleanupReviewPhotos(f.supabase, { now: NOW, apply: true });
  expect([...f.calls.buckets]).toEqual(['review-photos']);
  expect([...f.buckets['product-images'].keys()].sort()).toEqual(['banners/b1.jpg', 'categories/c1.jpg', 'products/p1.jpg']);
});
