// @vitest-environment node
// Reviews and their photos when the browser's session already belongs to
// another customer. Real API client and routes; only the database is replaced.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import sharp from 'sharp';
import { POST as reviews } from '../../app/api/reviews/route';
import { POST as photos } from '../../app/api/review-photos/route';
import { reviewsAPI } from '../services/api/reviews';
import { ANNA, BOB, PRODUCT, bearerOf, browserFetch, cookieOf, resetWorld, world } from './helpers/twoCustomers';

vi.mock('../lib/supabase-server', async () => {
  const { database } = await import('./helpers/twoCustomers');
  return { createServerSupabaseClient: database };
});
vi.mock('../lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));

const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).jpeg().toBuffer();
const file = () => new File([image], 'photo.jpg', { type: 'image/jpeg' });
const review = { productId: PRODUCT, rating: 5, comment: 'Juda yaxshi mahsulot' };
const changed = { code: 'CUSTOMER_CHANGED', status: 409 };

beforeEach(() => {
  resetWorld();
  vi.stubGlobal('fetch', vi.fn(browserFetch({ '/api/reviews': reviews, '/api/review-photos': photos })));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("a page that still shows Anna while the session is already Bob's", () => {
  beforeEach(() => { world.session = BOB; });

  test('her review is not published under his name', async () => {
    await expect(reviewsAPI.submit({ ...review, customerId: ANNA })).rejects.toMatchObject(changed);
    expect(world.tables.reviews).toEqual([]);
  });

  test('her photo is not stored as his', async () => {
    await expect(reviewsAPI.uploadPhoto(file(), PRODUCT, ANNA)).rejects.toMatchObject(changed);
    expect(world.files).toEqual([]);
    expect(world.tables.review_photos).toEqual([]);
  });
});

test("the customer's own review with a photo", async () => {
  const photo = await reviewsAPI.uploadPhoto(file(), PRODUCT, ANNA);
  const saved = await reviewsAPI.submit({ ...review, photoIds: [photo.id], customerId: ANNA });
  expect(saved.userId).toBe(ANNA);
  expect(world.tables.review_photos).toMatchObject([{ user_id: ANNA, review_id: saved.id }]);
});

describe('the server', () => {
  const sendReview = (headers) => reviews(new Request('http://localhost/api/reviews', { method: 'POST', headers, body: JSON.stringify(review) }));
  const sendPhoto = (headers) => {
    const body = new FormData();
    body.append('productId', PRODUCT);
    body.append('file', file());
    return photos(new Request('http://localhost/api/review-photos', { method: 'POST', headers, body }));
  };

  test('refuses a page opened before this release, which does not say who it shows', async () => {
    for (const send of [sendReview, sendPhoto]) {
      const res = await send({ cookie: cookieOf(ANNA) });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe('CUSTOMER_REQUIRED');
    }
    expect(world.tables.reviews).toEqual([]);
    expect(world.files).toEqual([]);
  });

  test('a photo meant for somebody else is refused before it is read', async () => {
    const request = new Request('http://localhost/api/review-photos', {
      method: 'POST', body: 'x', headers: { cookie: cookieOf(BOB), 'x-ailem-customer': ANNA, 'content-type': 'multipart/form-data; boundary=x' }
    });
    expect((await photos(request)).status).toBe(409);
    expect(request.bodyUsed).toBe(false);
  });

  test('the app: its token belongs to one customer, so the header is not needed', async () => {
    const app = { authorization: bearerOf(ANNA), cookie: cookieOf(BOB) };
    expect((await sendPhoto(app)).status).toBe(200);
    expect((await sendReview(app)).status).toBe(200);
    expect(world.tables.reviews.map(r => r.user_id)).toEqual([ANNA]);
    expect(world.tables.review_photos.map(p => p.user_id)).toEqual([ANNA]);
  });
});
