// Server-only helpers for review photos («Sharhlar» audit 2026-11-29, item 1).
//
// The format is decided by the file's bytes, never by its name or the
// browser's content type. Only JPEG, PNG and WebP are accepted. Metadata that
// may carry the phone's location or other details (EXIF / XMP / text chunks)
// is removed before the file is stored.

export const REVIEW_PHOTO_BUCKET = 'review-photos';
export const REVIEW_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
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

const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

// JPEG: drop APP1..APP15 (EXIF, XMP, …) and COM segments before the image
// data; keep APP0 (JFIF) and everything from SOS on.
function stripJpeg(b) {
  const parts = [b.subarray(0, 2)];
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const marker = b[p + 1];
    if (marker === 0xda) { parts.push(b.subarray(p)); return concat(parts); } // SOS: rest is image data
    if (marker === 0xd9) { parts.push(b.subarray(p)); return concat(parts); }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (len < 2 || p + 2 + len > b.length) return null;
    const drop = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!drop) parts.push(b.subarray(p, p + 2 + len));
    p += 2 + len;
  }
  return null;
}

// PNG: drop eXIf and text chunks (tEXt, zTXt, iTXt)
function stripPng(b) {
  const parts = [b.subarray(0, 8)];
  let p = 8;
  let sawEnd = false;
  while (p + 12 <= b.length) {
    const len = ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
    const type = ascii(b, p + 4, 4);
    const end = p + 12 + len;
    if (end > b.length) return null;
    if (!['eXIf', 'tEXt', 'zTXt', 'iTXt'].includes(type)) parts.push(b.subarray(p, end));
    p = end;
    if (type === 'IEND') { sawEnd = true; break; }
  }
  return sawEnd ? concat(parts) : null;
}

// WebP: drop EXIF and XMP chunks, clear their flags in VP8X, fix the RIFF size
function stripWebp(b) {
  const parts = [];
  let p = 12;
  while (p + 8 <= b.length) {
    const type = ascii(b, p, 4);
    const len = (b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16) | (b[p + 7] << 24)) >>> 0;
    const end = p + 8 + len + (len & 1);
    if (p + 8 + len > b.length) return null;
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = b.slice(p, Math.min(end, b.length));
      if (type === 'VP8X' && chunk.length > 8) chunk[8] &= ~(0x08 | 0x04);
      parts.push(chunk);
    }
    p = end;
  }
  const body = concat(parts);
  const header = new Uint8Array(12);
  header.set(b.subarray(0, 12));
  const size = body.length + 4;
  header[4] = size & 0xff; header[5] = (size >> 8) & 0xff; header[6] = (size >> 16) & 0xff; header[7] = (size >>> 24) & 0xff;
  return concat([header, body]);
}

// → cleaned bytes, or null when the file is not a well-formed image of that type
export function stripMetadata(bytes, mime) {
  if (mime === 'image/jpeg') return stripJpeg(bytes);
  if (mime === 'image/png') return stripPng(bytes);
  if (mime === 'image/webp') return stripWebp(bytes);
  return null;
}

export const reviewPhotoUrl = (id) => `/api/review-photos/${id}`;
