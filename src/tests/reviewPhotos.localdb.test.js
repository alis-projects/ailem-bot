// @vitest-environment node
// Review photos end to end against a RUNNING local app and a REAL local
// Supabase stack with supabase-migrations/secure-review-photos.sql applied.
// Skipped unless the LOCAL_* variables are set (same as
// ordersCheckout.localdb.test.js); refuses non-local URLs. Creates synthetic
// customers, a product and delivered orders; deletes everything afterwards.
import crypto from 'crypto';
import { deflateSync } from 'zlib';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { pageOf } from './helpers/customerPage';

const env = {
  app: process.env.LOCAL_APP_URL, url: process.env.LOCAL_DB_URL, anon: process.env.LOCAL_DB_ANON_KEY,
  service: process.env.LOCAL_DB_SERVICE_ROLE_KEY, bot: process.env.LOCAL_BOT_TOKEN,
  adminEmail: process.env.LOCAL_ADMIN_EMAIL, adminPassword: process.env.LOCAL_ADMIN_PASSWORD
};
const enabled = Object.values(env).every(Boolean);
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
if (enabled && (!LOCAL.test(env.app) || !LOCAL.test(env.url))) throw new Error('reviewPhotos.localdb: refusing non-local URLs');

// a real 2×2 PNG with an EXIF chunk carrying a fake location
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const be32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const chunk = (type, data) => { const td = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([be32(data.length), td, be32(crc(td))]); };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', Buffer.concat([be32(2), be32(2), Buffer.from([8, 2, 0, 0, 0])])),
  chunk('eXIf', Buffer.from('GPS-41.311N-69.240E')),
  chunk('IDAT', deflateSync(Buffer.from([0, 237, 34, 36, 237, 34, 36, 0, 255, 255, 255, 17, 24, 39]))),
  chunk('IEND', Buffer.alloc(0))]);

describe.skipIf(!enabled)('local stack: review photos through the server', () => {
  const tag = `rvp-${Date.now()}`;
  const customers = {
    a: 9_600_000_000 + Math.floor(Math.random() * 1e6),
    b: 9_610_000_000 + Math.floor(Math.random() * 1e6),
    c: 9_620_000_000 + Math.floor(Math.random() * 1e6),
    reviewed: 9_630_000_000 + Math.floor(Math.random() * 1e6)
  };
  let service, anon, admin, adminToken, productId, product2Id;
  const ids = {}; const cookies = {}; const orders = []; const reviews = [];
  let ipN = 0;
  const ip = () => `198.18.${Math.floor(++ipN / 250)}.${ipN % 250}`;

  const login = async (id, name) => {
    const data = { auth_date: Math.floor(Date.now() / 1000), id, first_name: name };
    const check = Object.entries(data).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
    const key = crypto.createHash('sha256').update(env.bot).digest();
    const res = await fetch(`${env.app}/api/auth/telegram-login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip() }, body: JSON.stringify({ ...data, hash: crypto.createHmac('sha256', key).update(check).digest('hex') }) });
    if (res.status !== 200) throw new Error(`login ${res.status}`);
    return res.headers.get('set-cookie').split(';')[0];
  };
  const upload = async (who, bytes, { type = 'image/png', name = 'rasm.png', product = productId } = {}) => {
    const form = new FormData();
    form.append('productId', product);
    form.append('file', new Blob([bytes], { type }), name);
    const res = await fetch(`${env.app}/api/review-photos`, { method: 'POST', headers: { 'x-forwarded-for': ip(), ...pageOf(cookies[who]) }, body: form });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const review = async (who, body) => {
    const res = await fetch(`${env.app}/api/reviews`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip(), ...pageOf(cookies[who]) }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    if (json?.review?.id) reviews.push(json.review.id);
    return { status: res.status, body: json };
  };
  const photo = async (url, headers = {}) => {
    const res = await fetch(`${env.app}${url}`, { headers: { 'x-forwarded-for': ip(), ...headers } });
    return { status: res.status, type: res.headers.get('content-type'), cache: res.headers.get('cache-control'), bytes: Buffer.from(await res.arrayBuffer()) };
  };

  beforeAll(async () => {
    service = createClient(env.url, env.service, { auth: { persistSession: false } });
    anon = createClient(env.url, env.anon, { auth: { persistSession: false } });
    admin = createClient(env.url, env.anon, { auth: { persistSession: false } });
    const { data: s, error: aErr } = await admin.auth.signInWithPassword({ email: env.adminEmail, password: env.adminPassword });
    if (aErr) throw aErr;
    adminToken = s.session.access_token;
    const { data: cat } = await service.from('categories').select('name').limit(1).single();
    const ins = async (table, row) => { const { data, error } = await service.from(table).insert(row).select('id').single(); if (error) throw new Error(`${table}: ${error.message}`); return data.id; };
    productId = await ins('products', { name: `${tag} choyshab`, price: 100000, image: 'x', category_name: cat.name, stock: 5, visible: true, variants: [] });
    product2Id = await ins('products', { name: `${tag} sochiq`, price: 50000, image: 'x', category_name: cat.name, stock: 5, visible: true, variants: [] });
    for (const [k, telegramId] of Object.entries(customers)) {
      ids[k] = await ins('users', { name: `${tag} ${k}`, telegram_id: telegramId, referral_code: `${tag}-${k}` });
    }
    const order = async (k, pid, status = 'delivered') => {
      const id = `${tag}-${k}-${orders.length}`;
      const { error } = await service.from('orders').insert({ id, order_number: id, user_id: ids[k], user_name: k, user_phone: '+998000000000', status, total: 100000, subtotal: 100000, delivery_fee: 0, items: [{ productId: pid, name: 'x', quantity: 1, price: 100000 }], delivery_info: { type: 'self_pickup' } });
      if (error) throw error;
      orders.push(id);
      return id;
    };
    await order('a', productId); await order('b', productId); await order('b', product2Id);
    await order('c', productId, 'approved'); // paid, not delivered: no right to review yet
    const reviewedOrder = await order('reviewed', productId);
    // The upload refusal should remain testable if the text-review request fails.
    reviews.push(await ins('reviews', {
      product_id: productId, user_id: ids.reviewed, order_id: reviewedOrder,
      user_name: 'Reviewed customer', rating: 5, comment: 'Avval yozilgan sharh',
      verified: true, approved: false
    }));
    for (const [k, telegramId] of Object.entries(customers)) {
      cookies[k] = await login(telegramId, `${tag} ${k}`);
    }
  });

  afterAll(async () => {
    if (!service) return;
    const { data: photos } = await service.from('review_photos').select('object_path').in('user_id', Object.values(ids));
    if (photos?.length) await service.storage.from('review-photos').remove(photos.map(p => p.object_path));
    await service.from('review_photos').delete().in('user_id', Object.values(ids));
    if (reviews.length) await service.from('reviews').delete().in('id', reviews);
    if (orders.length) await service.from('orders').delete().in('id', orders);
    await service.from('users').delete().in('id', Object.values(ids));
    await service.from('products').delete().in('id', [productId, product2Id]);
    await service.from('audit_logs').delete().in('entity_id', [productId, product2Id].map(String));
  });

  let photoA;
  test('text review without photos still works', async () => {
    const r = await review('b', { productId, rating: 5, comment: 'Faqat matnli sharh, rasmsiz' });
    expect(r.status).toBe(200);
    expect(r.body.review).toMatchObject({ approved: false, verified: true, images: [] });
  });

  test('upload: own photo accepted, stored without metadata in the private bucket', async () => {
    const r = await upload('a', PNG);
    expect(r.status).toBe(200);
    expect(r.body.photo.url).toBe(`/api/review-photos/${r.body.photo.id}`);
    photoA = r.body.photo;
    const { data: row } = await service.from('review_photos').select('*').eq('id', photoA.id).single();
    expect(row).toMatchObject({ user_id: ids.a, product_id: productId, review_id: null, mime_type: 'image/png' });
    const { data: blob } = await service.storage.from('review-photos').download(row.object_path);
    const stored = Buffer.from(await blob.arrayBuffer());
    expect(stored.includes(Buffer.from('GPS-41'))).toBe(false);
    expect(stored.subarray(0, 8).equals(PNG.subarray(0, 8))).toBe(true);
  });

  test('upload refusals: guest, no delivered purchase, already reviewed, wrong format, too large', async () => {
    expect((await upload(null, PNG)).status).toBe(401);
    expect((await upload('c', PNG)).body.error).toBe('purchase_required');
    expect(await upload('reviewed', PNG)).toMatchObject({ status: 409, body: { error: 'already_reviewed' } });
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(30)]);
    for (const [bytes, type, name] of [[html, 'image/png', 'rasm.png'], [svg, 'image/svg+xml', 'r.svg'], [gif, 'image/gif', 'r.gif'], [html, 'text/html', 'r.html']]) {
      const r = await upload('a', bytes, { type, name });
      expect(r.status, name).toBe(415);
      expect(r.body.error).toBe('unsupported_type');
    }
    const big = Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(5 * 1024 * 1024 + 10)]);
    expect((await upload('a', big)).status).toBe(413);
  });

  test('decoded with a pixel limit and stored as a fresh image', { timeout: 60_000 }, async () => {
    const sharp = (await import('sharp')).default;
    const bomb = await sharp({ create: { width: 8000, height: 6000, channels: 3, background: '#ffffff' } }).png({ compressionLevel: 9 }).toBuffer();
    const t0 = Date.now();
    const r = await upload('a', bomb);
    console.log(`pixel bomb ${bomb.length} bytes → ${r.status} in ${Date.now() - t0} ms`);
    expect(r).toMatchObject({ status: 422, body: { error: 'too_many_pixels' } });
    const jpg = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: '#ed2224' } }).jpeg().withMetadata({ exif: { IFD0: { Copyright: 'GPS-SECRET' } } }).toBuffer();
    const poly = Buffer.concat([jpg, Buffer.from('<html><script>alert(1)</script></html>')]);
    const t1 = Date.now();
    const ok = await upload('a', poly, { type: 'image/jpeg', name: 'rasm.jpg' });
    console.log(`3000×1500 JPEG ${poly.length} bytes → ${ok.status} in ${Date.now() - t1} ms`);
    expect(ok.status).toBe(200);
    const { data: row } = await service.from('review_photos').select('object_path, mime_type').eq('id', ok.body.photo.id).single();
    const { data: blob } = await service.storage.from('review-photos').download(row.object_path);
    const stored = Buffer.from(await blob.arrayBuffer());
    expect(stored.includes(Buffer.from('<script>'))).toBe(false);
    expect(stored.includes(Buffer.from('GPS-SECRET'))).toBe(false);
    const meta = await sharp(stored).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 2048, height: 1024 });
    expect(meta.exif).toBeUndefined();
  });

  test('before approval the photo is visible only to its author and admins', async () => {
    expect((await photo(photoA.url)).status).toBe(404);
    expect((await photo(photoA.url, { cookie: cookies.b })).status).toBe(404);
    const own = await photo(photoA.url, { cookie: cookies.a });
    expect(own).toMatchObject({ status: 200, type: 'image/png', cache: 'private, no-store' });
    expect((await photo(photoA.url, { Authorization: `Bearer ${adminToken}` })).status).toBe(200);
    // no direct way around the route
    const { data: direct } = await anon.storage.from('review-photos').download('x');
    expect(direct).toBe(null);
    expect((await fetch(`${env.url}/storage/v1/object/public/review-photos/${ids.a}/${photoA.id}.png`)).status).not.toBe(200);
    const { data: rows } = await anon.from('review_photos').select('id');
    expect(rows ?? []).toEqual([]);
  });

  test('only photos this customer uploaded for this review can be attached', async () => {
    // B's photo for another product
    const other = await upload('b', PNG, { product: product2Id });
    expect(other.status).toBe(200);
    expect((await review('a', { productId, rating: 4, comment: 'Begona rasm bilan sharh', photoIds: [other.body.photo.id] })).body.error).toBe('invalid_photo');
    expect((await review('a', { productId, rating: 4, comment: 'Mavjud emas rasm bilan sharh', photoIds: [crypto.randomUUID()] })).body.error).toBe('invalid_photo');
    expect((await review('a', { productId, rating: 4, comment: 'Havola orqali rasm bilan sharh', images: [`${env.url}/storage/v1/object/public/product-images/products/x.png`] })).body.error).toBe('invalid_photo');
    expect((await review('a', { productId, rating: 4, comment: 'Yaroqsiz identifikator bilan', photoIds: ['../x'] })).body.error).toBe('invalid_photo');
    // nothing was created by the refused attempts
    const { count } = await service.from('reviews').select('id', { count: 'exact', head: true }).eq('user_id', ids.a);
    expect(count).toBe(0);

    const ok = await review('a', { productId, rating: 4, comment: 'O\'z rasmim bilan sharh', photoIds: [photoA.id] });
    expect(ok.status).toBe(200);
    expect(ok.body.review.images).toEqual([photoA.url]);
    const { data: row } = await service.from('review_photos').select('review_id').eq('id', photoA.id).single();
    expect(row.review_id).toBe(ok.body.review.id);
  });

  test('after approval everyone sees the photo', async () => {
    const id = reviews[reviews.length - 1];
    expect((await photo(photoA.url)).status).toBe(404);
    await service.from('reviews').update({ approved: true }).eq('id', id);
    const pub = await photo(photoA.url);
    expect(pub).toMatchObject({ status: 200, type: 'image/png', cache: 'public, max-age=3600' });
    expect(pub.bytes.includes(Buffer.from('GPS-41'))).toBe(false);
  });

  test('product-images: anonymous upload refused, admin upload still works', async () => {
    const name = `products/${tag}.png`;
    const { error: anonErr } = await anon.storage.from('product-images').upload(name, PNG, { contentType: 'image/png' });
    expect(anonErr).toBeTruthy();
    const { error: adminErr } = await admin.storage.from('product-images').upload(name, PNG, { contentType: 'image/png' });
    expect(adminErr).toBe(null);
    await service.storage.from('product-images').remove([name]);
  });
  // last: the server stops reading this body and closes the connection,
  // so no other request of this file may reuse it afterwards
  test('size is limited before parsing, also without Content-Length (chunked body)', async () => {
    let sent = 0;
    const body = new ReadableStream({
      pull(c) { if (sent >= 8 * 1024 * 1024) return c.close(); sent += 256 * 1024; c.enqueue(new Uint8Array(256 * 1024)); }
    });
    const res = await fetch(`${env.app}/api/review-photos`, {
      method: 'POST', duplex: 'half', body,
      headers: { 'content-type': 'multipart/form-data; boundary=x', 'x-forwarded-for': ip(), ...pageOf(cookies.a) }
    });
    expect(res.status).toBe(413);
    // a stranger's body is not read at all
    const guest = await fetch(`${env.app}/api/review-photos`, { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x', 'x-forwarded-for': ip() }, body: 'x' });
    expect(guest.status).toBe(401);
  });

});
