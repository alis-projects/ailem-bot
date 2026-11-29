// @vitest-environment node
// Review photos: real format by bytes (JPEG / PNG / WebP only), decoded and
// encoded again under a pixel limit (no metadata, no hidden extra data),
// request body read with a hard cap.
import { describe, expect, test } from 'vitest';
import sharp from 'sharp';
import { deflateSync } from 'node:zlib';
import {
  sniffImage, reencodeImage, readBodyLimited, isUuid, reviewPhotoUrl,
  REVIEW_PHOTO_MAX_SIDE, REVIEW_PHOTO_MAX_PIXELS
} from '../lib/reviewPhotos';

const has = (bytes, text) => Buffer.from(bytes).includes(Buffer.from(text));
const solid = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 237, g: 34, b: 36 } } });
const EXIF = { IFD0: { Copyright: 'GPS-41.311N-SECRET', Artist: 'secret-phone' } };

// PNG with an eXIf chunk and a tEXt chunk, built by hand
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const be32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const chunk = (type, data) => { const td = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([be32(data.length), td, be32(crc(td))]); };
const pngWithText = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', Buffer.concat([be32(2), be32(2), Buffer.from([8, 2, 0, 0, 0])])),
  chunk('eXIf', Buffer.from('GPS-41.311N-SECRET')), chunk('tEXt', Buffer.from('Comment\0text-secret')),
  chunk('IDAT', deflateSync(Buffer.from([0, 237, 34, 36, 237, 34, 36, 0, 255, 255, 255, 17, 24, 39]))),
  chunk('IEND', Buffer.alloc(0))]);

describe('sniffImage: by bytes, not by name or declared type', () => {
  test('accepted formats', async () => {
    expect(sniffImage(new Uint8Array(await solid(4, 4).jpeg().toBuffer()))).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
    expect(sniffImage(new Uint8Array(await solid(4, 4).png().toBuffer()))).toEqual({ mime: 'image/png', ext: 'png' });
    expect(sniffImage(new Uint8Array(await solid(4, 4).webp().toBuffer()))).toEqual({ mime: 'image/webp', ext: 'webp' });
  });
  test.each([
    ['HTML', Buffer.from('<html><script>alert(1)</script></html>')],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['GIF', Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20)])],
    ['PDF', Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(20)])],
    ['too short', Buffer.from([0xff, 0xd8])],
    ['RIFF but not WebP (WAV)', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(8)])]
  ])('%s → refused', (_, bytes) => expect(sniffImage(new Uint8Array(bytes))).toBe(null));
});

describe('reencodeImage: decoded and encoded again', () => {
  test.each([
    ['JPEG', 'image/jpeg', (i) => i.jpeg()],
    ['WebP', 'image/webp', (i) => i.webp()]
  ])('%s: EXIF removed, same format, still a valid image', async (_, mime, enc) => {
    const src = new Uint8Array(await enc(solid(300, 200)).withMetadata({ exif: EXIF }).toBuffer());
    expect((await sharp(src).metadata()).exif).toBeTruthy();
    const out = await reencodeImage(src, sniffImage(src));
    expect(out).toMatchObject({ ok: true, mime, width: 300, height: 200 });
    const meta = await sharp(out.bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(has(out.bytes, 'SECRET')).toBe(false);
  });

  test('PNG: eXIf and text chunks gone', async () => {
    const out = await reencodeImage(new Uint8Array(pngWithText), sniffImage(new Uint8Array(pngWithText)));
    expect(out).toMatchObject({ ok: true, mime: 'image/png', width: 2, height: 2 });
    expect(has(out.bytes, 'SECRET')).toBe(false);
    expect(has(out.bytes, 'text-secret')).toBe(false);
  });

  test('hidden data after the image (polyglot) is not kept', async () => {
    const img = await solid(50, 50).jpeg().toBuffer();
    const poly = new Uint8Array(Buffer.concat([img, Buffer.from('<html><script>alert(1)</script></html>')]));
    const out = await reencodeImage(poly, sniffImage(poly));
    expect(out.ok).toBe(true);
    expect(has(out.bytes, '<script>')).toBe(false);
  });

  test('big photos are scaled down to the longest side', async () => {
    const src = new Uint8Array(await solid(4000, 1000).jpeg().toBuffer());
    const out = await reencodeImage(src, sniffImage(src));
    expect(out).toMatchObject({ ok: true, width: REVIEW_PHOTO_MAX_SIDE, height: 512 });
  });

  test('pixel limit: a small file that decodes to too many pixels is refused', async () => {
    const bomb = new Uint8Array(await solid(8000, 6000).png({ compressionLevel: 9 }).toBuffer());
    expect(8000 * 6000).toBeGreaterThan(REVIEW_PHOTO_MAX_PIXELS);
    expect(bomb.length).toBeLessThan(5 * 1024 * 1024);
    expect(await reencodeImage(bomb, sniffImage(bomb))).toEqual({ ok: false, error: 'too_many_pixels' });
  });

  test('right magic bytes but not a decodable image, or a different real format → refused', async () => {
    const fakePng = new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not really a png at all')]));
    expect(await reencodeImage(fakePng, sniffImage(fakePng))).toEqual({ ok: false, error: 'unsupported_type' });
    const jpg = new Uint8Array(await solid(10, 10).jpeg().toBuffer());
    expect(await reencodeImage(jpg, { mime: 'image/png', ext: 'png' })).toEqual({ ok: false, error: 'unsupported_type' });
  });
});

describe('readBodyLimited', () => {
  const streamOf = (sizes) => new Request('http://x/', {
    method: 'POST', duplex: 'half',
    body: new ReadableStream({ start(c) { for (const n of sizes) c.enqueue(new Uint8Array(n)); c.close(); } })
  });
  test('reads up to the cap, stops after it (without Content-Length)', async () => {
    expect((await readBodyLimited(streamOf([1000, 1000]), 2000)).length).toBe(2000);
    expect(await readBodyLimited(streamOf([1000, 1000, 1]), 2000)).toBe(null);
  });
});

test('helpers', () => {
  expect(isUuid('11111111-2222-4333-8444-555555555555')).toBe(true);
  expect(isUuid('../x')).toBe(false);
  expect(reviewPhotoUrl('abc')).toBe('/api/review-photos/abc');
});
