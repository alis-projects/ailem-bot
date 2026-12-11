// @vitest-environment node
import { randomInt, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { GET as getCatalog } from '../../app/api/catalog/route';
import { GET as getCategories } from '../../app/api/categories/route';
import { GET as getProduct } from '../../app/api/products/[id]/route';
import { GET as getPoints } from '../../app/api/delivery/points/route';
import { GET as getRates } from '../../app/api/delivery/rates/route';
import { GET as getSettings } from '../../app/api/settings/public/route';
import { GET as getBonus } from '../../app/api/me/bonus/route';
import { signBearerSession, signSession } from '../lib/customerSession';

const url = process.env.LOCAL_DB_URL;
const key = process.env.LOCAL_DB_SERVICE_ROLE_KEY;
const enabled = Boolean(url && key);
if (enabled && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) {
  throw new Error('Refusing public API tests against a non-local database');
}

const id = () => randomUUID();
const secret = 'synthetic-session-secret-for-public-api-tests';
const request = headers => new Request('http://127.0.0.1/', { headers });
const productContext = productId => ({ params: Promise.resolve({ id: productId }) });
const tag = 'Read API ' + id().slice(0, 8);
const photo = 'https://example.test/fixture.jpg';
const categoryVisible = { id: id(), name: tag + ' open', image: photo, visible: true };
const categoryHidden = { id: id(), name: tag + ' hidden', image: photo, visible: false };
const productVisible = { id: id(), visible: true };
const productHidden = { id: id(), visible: false };
const pointActive = id();
const pointDisabled = id();
const pointLegacyDisabled = id();
const rateId = id();
const sessionId = id();
const buyerId = id();
const secondBuyerId = id();
const buyerTid = randomInt(8_003_000_000_000, 8_004_000_000_000);

describe.skipIf(!enabled)('storefront read routes on local Supabase', () => {
  let db;
  let variantId;
  const insert = async (table, rows) => expect((await db.from(table).insert(rows)).error).toBeNull();
  const remove = async (table, ids) => expect((await db.from(table).delete().in('id', ids)).error).toBeNull();

  beforeAll(async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', key);
    vi.stubEnv('CUSTOMER_SESSION_SECRET', secret);
    db = createClient(url, key, { auth: { persistSession: false } });

    await insert('categories', [categoryVisible, categoryHidden]);
    await insert('products', [productVisible, productHidden].map(product => ({
      ...product,
      name: product.visible ? tag : tag + ' unpublished product',
      image: photo,
      price: 215_000,
      stock: 5,
      category_name: product.visible ? categoryHidden.name : categoryVisible.name,
      description: '<p>test description</p>',
      barcode: 'private-product-barcode',
      uzum_url: 'https://example.test/retired-marketplace-link',
      variants: [{
        color: 'Oq', size: '50x70', price: '98000', stock: 5,
        barcode: 'private-variant-barcode', sku: 'internal sku', volume_pricing: []
      }],
      a_plus_content: { modules: [{ type: 'text', content: 'visible', barcode: 'private-a-plus-barcode' }] }
    })));
    const { data: storedProduct, error: readError } = await db.from('products').select('variants')
      .eq('id', productVisible.id).single();
    expect(readError).toBeNull();
    variantId = storedProduct.variants[0].variant_id;
    expect(variantId).toEqual(expect.any(String));
    await insert('reviews', [
      { product_id: productVisible.id, user_name: 'Public reviewer', comment: 'approved test', rating: 5, approved: true },
      { product_id: productVisible.id, user_name: 'Draft reviewer', comment: 'draft test', rating: 1, approved: false }
    ]);
    const point = { name: tag, state: tag, city: tag, courier_service: 'UzPost', address: 'Test only' };
    const { error: legacyColumn } = await db.from('pickup_points').select('is_active').limit(0);
    await insert('pickup_points', [
      { ...point, id: pointActive, active: true },
      { ...point, id: pointDisabled, active: false },
      ...(legacyColumn ? [] : [{ ...point, id: pointLegacyDisabled, active: true, is_active: false }])
    ]);
    await insert('shipping_rates', {
      id: rateId, courier: 'UzPost', state: tag, first_kg: 0, additional_kg: 0, payment_type: 'prepaid'
    });
    await insert('users', [
      { id: buyerId, telegram_id: buyerTid, name: tag, referral_code: 'A' + buyerId.slice(0, 6), bonus_points: 25 },
      { id: secondBuyerId, telegram_id: buyerTid + 1, name: tag, referral_code: 'B' + secondBuyerId.slice(0, 6), bonus_points: 70 }
    ]);
    await insert('customer_mobile_sessions', {
      id: sessionId, user_id: buyerId, telegram_proof_hash: sessionId.replaceAll('-', '').repeat(2),
      expires_at: new Date(Date.now() + 600_000).toISOString()
    });
  });

  afterAll(async () => {
    try {
      await remove('customer_mobile_sessions', [sessionId]);
      await remove('users', [buyerId, secondBuyerId]);
      await remove('shipping_rates', [rateId]);
      await remove('pickup_points', [pointActive, pointDisabled, pointLegacyDisabled]);
      await remove('products', [productVisible.id, productHidden.id]);
      await remove('categories', [categoryVisible.id, categoryHidden.id]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('catalog and product detail expose only visible products, categories and approved reviews', async () => {
    const response = await getCatalog(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toMatch(/^public, max-age=\d+, s-maxage=\d+$/);
    const catalog = await response.json();
    const summary = catalog.products.find(product => product.id === productVisible.id);
    expect(summary).toMatchObject({ category: null, rating: 5, reviewCount: 1,
      variants: [{ variantId, price: 98_000 }] });
    expect(summary).not.toHaveProperty('description');
    expect(catalog.products.some(product => product.id === productHidden.id)).toBe(false);
    expect(catalog.categories).toContainEqual(expect.objectContaining({ id: categoryVisible.id }));
    expect((await (await getCategories(request())).json()).categories).toEqual(catalog.categories);
    expect(JSON.stringify(catalog)).not.toContain(categoryHidden.name);
    expect(JSON.stringify(catalog)).not.toMatch(/barcode|volume_pricing|uzumUrl|uzum_url/);

    const detail = await getProduct(request(), productContext(productVisible.id.toUpperCase()));
    expect(detail.status).toBe(200);
    const { product } = await detail.json();
    expect(product).toMatchObject({
      ...summary, description: '<p>test description</p>',
      aPlusContent: { modules: [{ type: 'text', content: 'visible' }] }
    });
    expect(product.reviews).toEqual([expect.objectContaining({ rating: 5, comment: 'approved test' })]);
    expect(JSON.stringify(product)).not.toMatch(/barcode|volume_pricing|order_id|user_id|uzumUrl|uzum_url/);

    for (const missing of [productHidden.id, id(), 'invalid']) {
      const response = await getProduct(request({ Authorization: 'Bearer invalid' }), productContext(missing));
      expect(response.status).toBe(404);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await response.json()).toEqual({ error: 'NOT_FOUND' });
    }
  });

  test('delivery excludes disabled points and preserves explicit zero fees', async () => {
    const pointResponse = await getPoints(request());
    expect(pointResponse.status).toBe(200);
    const { points } = await pointResponse.json();
    expect(points.filter(point => point.name === tag).map(point => point.id)).toEqual([pointActive]);

    const rateResponse = await getRates(request());
    expect(rateResponse.status).toBe(200);
    const { rates } = await rateResponse.json();
    expect(rates).toContainEqual({ id: rateId, courier: 'UzPost', state: tag, firstKg: 0, additionalKg: 0, paymentType: 'prepaid' });

    const settings = await getSettings(request());
    expect(settings.status).toBe(200);
    expect(Object.keys(await settings.json()).sort()).toEqual(['banners', 'purchaseBonusPercent', 'saleTimer']);
  });

  test('bonus is isolated by session, uses cookie and Bearer, and is never cached', async () => {
    const cookie = (uid, tid) => 'ailem_session=' + signSession({ uid, tid }, secret);
    const bearer = signBearerSession({ uid: buyerId, tid: buyerTid, sid: sessionId }, secret);
    const firstCookie = cookie(buyerId, buyerTid);
    const secondCookie = cookie(secondBuyerId, buyerTid + 1);
    const bearerHeaders = { Authorization: 'Bearer ' + bearer };
    const assertBalance = async (headers, amount) => {
      const response = await getBonus(request(headers));
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await response.json()).toEqual({ balance: amount });
    };
    const assertUnauthorized = async headers => {
      const response = await getBonus(request(headers));
      expect(response.status).toBe(401);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await response.json()).toEqual({ error: 'SESSION_REQUIRED' });
    };
    await assertUnauthorized();
    await assertBalance({ Cookie: firstCookie }, 25);
    await assertBalance({ Cookie: secondCookie }, 70);
    await assertBalance({ ...bearerHeaders, Cookie: secondCookie }, 25);
    await assertUnauthorized({ Authorization: 'Bearer invalid', Cookie: firstCookie });

    expect((await db.from('customer_mobile_sessions').update({ revoked_at: new Date().toISOString() })
      .eq('id', sessionId)).error).toBeNull();
    await assertUnauthorized(bearerHeaders);
    await assertBalance({ Cookie: firstCookie }, 25);
  });
});
