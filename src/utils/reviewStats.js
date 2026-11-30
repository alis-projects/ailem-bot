// Rating and number of reviews of a product, from its APPROVED reviews only
// (Sharhlar audit item 10). Used by the product card / page, «Ommabop» and
// the recommendations, so all of them agree and follow moderation.
//
// products.rating / products.review_count in the database are not read for
// this and are never written here (they were never kept up to date; in
// production all 37 products have 0 / 0 as of 2026-11-30).

const validRating = (r) => {
  const n = Number(r);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
};

// → { rating: average (0 when there are none), count }
export function approvedReviewStats(reviews) {
  let sum = 0; let count = 0;
  for (const r of Array.isArray(reviews) ? reviews : []) {
    if (r?.approved !== true) continue;
    const v = validRating(r.rating);
    if (v === null) continue;
    sum += v; count += 1;
  }
  return { rating: count ? sum / count : 0, count };
}

// product with rating / reviewCount taken from its approved reviews
export function withReviewStats(product) {
  if (!product) return product;
  const { rating, count } = approvedReviewStats(product.reviews);
  return { ...product, rating, reviewCount: count };
}

// the rating as shown next to the stars: one decimal ("4.5")
export const formatRating = (rating) => (Number(rating) || 0).toFixed(1);

// Keep a product's attached reviews in line after moderation in the admin
// panel (approve: add / mark approved; delete: remove), then recount.
export function applyModeration(products, review, change) {
  const pid = String(review?.productId ?? review?.product_id ?? '');
  if (!pid) return products;
  return (Array.isArray(products) ? products : []).map(p => {
    if (String(p.id) !== pid) return p;
    const others = (p.reviews || []).filter(r => r.id !== review.id);
    const reviews = change === 'approve'
      ? [...others, {
          id: review.id,
          userName: review.userName ?? review.user_name,
          rating: review.rating,
          comment: review.comment,
          images: Array.isArray(review.images) ? review.images : [],
          verified: review.verified === true,
          date: (review.createdAt ?? review.created_at ?? '').split('T')[0],
          approved: true
        }]
      : others;
    return withReviewStats({ ...p, reviews });
  });
}
