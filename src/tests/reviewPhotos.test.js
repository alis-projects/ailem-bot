// @vitest-environment node
// Review photo checks: real format by bytes (JPEG / PNG / WebP only) and
// metadata removal (EXIF / XMP / text) before storing.
import { describe, expect, test } from 'vitest';
import { deflateSync } from 'node:zlib';
import { sniffImage, stripMetadata, isUuid, reviewPhotoUrl } from '../lib/reviewPhotos';

const u8 = (...parts) => {
  const arrs = parts.map(p => (typeof p === 'string' ? new TextEncoder().encode(p) : p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
};
const has = (bytes, text) => Buffer.from(bytes).includes(Buffer.from(text));

// --- PNG ---
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type, data) => { const td = u8(type, data); return u8(be32(data.length), td, be32(crc(td))); };
const png = (extra = []) => u8([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  chunk('IHDR', u8(be32(1), be32(1), [8, 2, 0, 0, 0])), ...extra,
  chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0]))), chunk('IEND', new Uint8Array()));

// --- JPEG (marker structure only) ---
const seg = (marker, body) => u8([0xff, marker, ((body.length + 2) >> 8) & 255, (body.length + 2) & 255], body);
const jpeg = u8([0xff, 0xd8], seg(0xe0, u8('JFIF\0', [1, 1, 0, 0, 1, 0, 1, 0, 0])), seg(0xe1, u8('Exif\0\0GPS-SECRET')), seg(0xfe, u8('comment-secret')),
  seg(0xdb, new Uint8Array(65)), seg(0xda, u8([1, 1, 0, 0, 63, 0])), [0x12, 0x34, 0xff, 0x00, 0x56], [0xff, 0xd9]);

// --- WebP (RIFF chunks) ---
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const rchunk = (type, data) => u8(type, le32(data.length), data, data.length & 1 ? [0] : []);
const webpBody = u8('WEBP', rchunk('VP8X', u8([0x08 | 0x04 | 0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0])), rchunk('VP8L', u8([0x2f, 0, 0, 0, 0x10, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0])),
  rchunk('EXIF', u8('GPS-SECRET')), rchunk('XMP ', u8('<x:xmpmeta>secret</x:xmpmeta>')));
const webp = u8('RIFF', le32(webpBody.length), webpBody);

describe('sniffImage: by bytes, not by name or declared type', () => {
  test('accepted formats', () => {
    expect(sniffImage(png())).toEqual({ mime: 'image/png', ext: 'png' });
    expect(sniffImage(jpeg)).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
    expect(sniffImage(webp)).toEqual({ mime: 'image/webp', ext: 'webp' });
  });
  test.each([
    ['HTML', u8('<html><script>alert(1)</script></html>')],
    ['SVG', u8('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['GIF', u8('GIF89a', new Uint8Array(20))],
    ['PDF', u8('%PDF-1.7', new Uint8Array(20))],
    ['ZIP', u8([0x50, 0x4b, 0x03, 0x04], new Uint8Array(20))],
    ['too short', u8([0xff, 0xd8])],
    ['RIFF but not WebP (WAV)', u8('RIFF', le32(4), 'WAVE', new Uint8Array(8))]
  ])('%s → refused', (_, bytes) => expect(sniffImage(bytes)).toBe(null));
});

describe('stripMetadata', () => {
  test('PNG: eXIf / tEXt / iTXt / zTXt removed, image chunks kept, still a PNG', () => {
    const src = png([chunk('eXIf', u8('GPS-SECRET')), chunk('tEXt', u8('Author\0secret')), chunk('iTXt', u8('x\0\0\0\0\0secret')), chunk('zTXt', u8('k\0\0', deflateSync(Buffer.from('secret'))))]);
    const out = stripMetadata(src, 'image/png');
    expect(has(src, 'secret')).toBe(true);
    expect(has(out, 'secret')).toBe(false);
    expect(Buffer.from(out).equals(Buffer.from(png()))).toBe(true);
    expect(sniffImage(out).mime).toBe('image/png');
  });
  test('JPEG: APP1 (EXIF) and COM removed, APP0 / tables / image data kept', () => {
    const out = stripMetadata(jpeg, 'image/jpeg');
    expect(has(out, 'GPS-SECRET')).toBe(false);
    expect(has(out, 'comment-secret')).toBe(false);
    expect(has(out, 'JFIF')).toBe(true);
    expect(Buffer.from(out.subarray(-7)).equals(Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9]))).toBe(true);
    expect(sniffImage(out).mime).toBe('image/jpeg');
  });
  test('WebP: EXIF / XMP chunks removed, VP8X flags cleared, RIFF size fixed', () => {
    const out = stripMetadata(webp, 'image/webp');
    expect(has(out, 'GPS-SECRET')).toBe(false);
    expect(has(out, 'xmpmeta')).toBe(false);
    expect(has(out, 'VP8L')).toBe(true);
    const size = out[4] | (out[5] << 8) | (out[6] << 16) | (out[7] << 24);
    expect(size).toBe(out.length - 8);
    expect(out[20] & 0x0c).toBe(0);      // EXIF / XMP flags off
    expect(out[20] & 0x10).toBe(0x10);   // other flags kept
  });
  test('broken files are refused', () => {
    expect(stripMetadata(u8([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2]), 'image/jpeg')).toBe(null);
    expect(stripMetadata(png().subarray(0, 40), 'image/png')).toBe(null);
    expect(stripMetadata(u8('anything'), 'image/gif')).toBe(null);
  });
});

test('helpers', () => {
  expect(isUuid('11111111-2222-4333-8444-555555555555')).toBe(true);
  expect(isUuid('../x')).toBe(false);
  expect(reviewPhotoUrl('abc')).toBe('/api/review-photos/abc');
});
