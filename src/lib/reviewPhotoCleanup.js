// Cleanup of the PRIVATE bucket «review-photos» (Sharhlar audit item 9).
// Server only (service role). Never touches any other bucket — product,
// category and banner pictures live in «product-images» and are not listed,
// read or removed here.
//
// What is removed (only files older than the grace period):
//   1. review_photos rows with review_id IS NULL — the review was deleted
//      (FK ON DELETE SET NULL) or the form was never sent — and their files;
//   2. files in the bucket with no review_photos row at all (the row was
//      removed above but the storage call failed, the user was deleted, or an
//      upload stopped between storing the file and writing the row).
// Kept: every photo attached to a review (on moderation or published), and
// anything younger than the grace period (a customer may still be filling
// in the form; the upload writes the file a moment before its row).
//
// Safe to repeat:
//   * a row is deleted only if, at that moment, it is still unattached and
//     old enough (one DELETE … WHERE review_id IS NULL AND created_at < cutoff),
//     so a photo attached meanwhile is never touched;
//   * the file is removed after its row; if storage fails, the file stays
//     without a row and step 2 of the next run removes it;
//   * removing a file that is already gone is not an error.
// With apply = false (the default) nothing is changed — only counted.

import { REVIEW_PHOTO_BUCKET } from './reviewPhotos';

export const REVIEW_PHOTO_UNATTACHED_GRACE_MS = 24 * 60 * 60 * 1000;
const PAGE = 1000;
const CHUNK = 100;

const chunks = (list, n = CHUNK) => {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
};

// every file in the bucket: [{ path, createdAt }] — files sit in <userId>/<photoId>.<ext>
async function listBucket(storage) {
  const files = [];
  const walk = async (prefix, depth) => {
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await storage.list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw Object.assign(new Error(`storage list: ${error.message || error}`), { step: 'list' });
      for (const e of data || []) {
        const path = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.id === null || e.id === undefined) {
          if (depth < 2) await walk(path, depth + 1); // folder
        } else {
          files.push({ path, createdAt: e.created_at || e.updated_at || null });
        }
      }
      if (!data || data.length < PAGE) break;
    }
  };
  await walk('', 0);
  return files;
}

export async function cleanupReviewPhotos(supabase, { apply = false, now = new Date(), graceMs = REVIEW_PHOTO_UNATTACHED_GRACE_MS } = {}) {
  const cutoff = new Date(now.getTime() - graceMs).toISOString();
  const storage = supabase.storage.from(REVIEW_PHOTO_BUCKET);
  const report = {
    apply, cutoff, bucket: REVIEW_PHOTO_BUCKET,
    unattachedRows: 0, rowsDeleted: 0,
    orphanFiles: 0, filesRemoved: 0,
    keptRecent: 0, errors: []
  };

  // 1. unattached rows older than the cutoff
  const { data: rows, error: rErr } = await supabase.from('review_photos')
    .select('id, object_path').is('review_id', null).lt('created_at', cutoff).limit(5000);
  if (rErr) throw rErr;
  report.unattachedRows = (rows || []).length;
  if (apply) {
    for (const part of chunks(rows || [])) {
      const { data: gone, error: dErr } = await supabase.from('review_photos').delete()
        .in('id', part.map(r => r.id)).is('review_id', null).lt('created_at', cutoff)
        .select('object_path');
      if (dErr) { report.errors.push({ step: 'delete_rows', message: dErr.message }); continue; }
      report.rowsDeleted += (gone || []).length;
      const paths = (gone || []).map(g => g.object_path);
      if (!paths.length) continue;
      const { error: sErr } = await storage.remove(paths);
      if (sErr) report.errors.push({ step: 'remove_files', message: sErr.message || String(sErr), retry: 'next run (files without a row)' });
      else report.filesRemoved += paths.length;
    }
  }

  // 2. files without a row
  let files;
  try {
    files = await listBucket(storage);
  } catch (e) {
    report.errors.push({ step: 'list', message: e.message, retry: 'next run' });
    return report;
  }
  const old = files.filter(f => f.createdAt && f.createdAt < cutoff);
  report.keptRecent = files.length - old.length;
  const known = new Set();
  for (const part of chunks(old.map(f => f.path))) {
    const { data, error } = await supabase.from('review_photos').select('object_path').in('object_path', part);
    if (error) throw error;
    for (const r of data || []) known.add(r.object_path);
  }
  const orphans = old.filter(f => !known.has(f.path)).map(f => f.path);
  report.orphanFiles = orphans.length;
  if (apply) {
    for (const part of chunks(orphans)) {
      const { error } = await storage.remove(part);
      if (error) report.errors.push({ step: 'remove_orphans', message: error.message || String(error), retry: 'next run' });
      else report.filesRemoved += part.length;
    }
  }
  return report;
}
