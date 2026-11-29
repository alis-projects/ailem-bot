// Server-only helpers for review photos («Sharhlar» audit 2026-11-29, item 1).
//
// The format is first decided by the file's bytes, never by its name or the
// browser's content type: only JPEG, PNG and WebP. Then the file is decoded
// with sharp under a pixel limit (decompression bombs are refused) and
// encoded again — only the pixels are kept: no EXIF / XMP / ICC / text, no
// hidden extra data, one frame. Big photos are scaled down.
//
// sharp is loaded only when a photo is processed, so the routes that do not
// handle files (POST /api/reviews, GET /api/review-photos/<id>) never depend
// on the native image library.
let sharpModule = null;
const loadSharp = async () => (sharpModule ??= (await import('sharp')).default);

export const REVIEW_PHOTO_BUCKET = 'review-photos';
export const REVIEW_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
// whole multipart request (file + small fields); checked before parsing
export const REVIEW_PHOTO_MAX_BODY = REVIEW_PHOTO_MAX_BYTES + 64 * 1024;
// decoded size limit (width × height) and the longest side after re-encoding
export const REVIEW_PHOTO_MAX_PIXELS = 40_000_000;
export const REVIEW_PHOTO_MAX_SIDE = 2048;
export const REVIEW_PHOTOS_PER_REVIEW = 5;
// photos uploaded for one product and not attached to a review yet
export const REVIEW_PHOTOS_PENDING_MAX = 10;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

const RECEIVED = ['delivered', 'completed'];
const itemProductId = (it) => String(it?.productId ?? it?.product_id ?? it?.id ?? '');

// May this signed-in customer review this product? Same rule as POST
// /api/reviews: a delivered / completed order of theirs with the product, and
// no review of theirs for it yet.
//   → { ok: true, orders } | { ok: false, status, error }
export async function reviewEligibility(supabase, customer, productId) {
  const { data: orders, error: oErr } = await supabase
    .from('orders').select('id, items, status').eq('user_id', String(customer.id)).in('status', RECEIVED);
  if (oErr) throw oErr;
  const bought = (orders || []).filter((o) => (Array.isArray(o.items) ? o.items : []).some((it) => itemProductId(it) === productId));
  if (!bought.length) return { ok: false, status: 403, error: 'purchase_required' };
  const { count, error: dErr } = await supabase
    .from('reviews').select('id', { count: 'exact', head: true }).eq('user_id', customer.id).eq('product_id', productId);
  if (dErr) throw dErr;
  if (count) return { ok: false, status: 409, error: 'already_reviewed' };
  return { ok: true, orders: bought };
}

const ascii = (b, start, len) => String.fromCharCode(...b.subarray(start, start + len));

// → { mime, ext } or null
export function sniffImage(b) {
  if (!(b instanceof Uint8Array) || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return { mime: 'image/png', ext: 'png' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

const ENCODERS = {
  'image/jpeg': (img) => img.jpeg({ quality: 85 }),
  'image/png': (img) => img.png({ compressionLevel: 9 }),
  'image/webp': (img) => img.webp({ quality: 85 })
};
const SHARP_FORMAT = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

// Decode and encode again in the same format.
//   → { ok: true, bytes, mime, ext, width, height }
//   | { ok: false, error: 'unsupported_type' | 'too_many_pixels' }
export async function reencodeImage(bytes, kind) {
  const sharp = await loadSharp();
  let meta;
  try {
    meta = await sharp(bytes, { limitInputPixels: REVIEW_PHOTO_MAX_PIXELS, failOn: 'error' }).metadata();
  } catch (err) {
    return { ok: false, error: /pixel limit/i.test(String(err?.message)) ? 'too_many_pixels' : 'unsupported_type' };
  }
  if (SHARP_FORMAT[meta.format] !== kind.mime) return { ok: false, error: 'unsupported_type' };
  if (!meta.width || !meta.height) return { ok: false, error: 'unsupported_type' };
  if (meta.width * meta.height > REVIEW_PHOTO_MAX_PIXELS) return { ok: false, error: 'too_many_pixels' };
  try {
    // 1. decode to raw pixels (camera orientation applied, scaled down)
    const pixels = await sharp(bytes, { limitInputPixels: REVIEW_PHOTO_MAX_PIXELS, failOn: 'error', animated: false })
      .rotate()
      .resize({ width: REVIEW_PHOTO_MAX_SIDE, height: REVIEW_PHOTO_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    // 2. a new file from those pixels only — nothing of the original file
    //    (EXIF, XMP, ICC, PNG text chunks, trailing data) can come along
    const fresh = sharp(pixels.data, { raw: { width: pixels.info.width, height: pixels.info.height, channels: pixels.info.channels } });
    const { data, info } = await ENCODERS[kind.mime](fresh).toBuffer({ resolveWithObject: true });
    if (!data?.length || data.length > REVIEW_PHOTO_MAX_BYTES) return { ok: false, error: 'unsupported_type' };
    return { ok: true, bytes: new Uint8Array(data), mime: kind.mime, ext: kind.ext, width: info.width, height: info.height };
  } catch (err) {
    return { ok: false, error: /pixel limit/i.test(String(err?.message)) ? 'too_many_pixels' : 'unsupported_type' };
  }
}

// Read the request body with a hard cap — nothing beyond `max` bytes is
// buffered, whatever Content-Length says (or when it is missing).
//   → Uint8Array | null (too large)
export async function readBodyLimited(request, max) {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export const reviewPhotoUrl = (id) => `/api/review-photos/${id}`;
