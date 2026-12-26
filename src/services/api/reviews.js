import { supabase } from '../../lib/supabase';

// ============================================
// REVIEWS API
// ============================================

export const reviewsAPI = {
  // Helper function to map database fields to app format
  _mapReviewFromDB(review) {
    return {
      ...review,
      productName: review.products?.name || "Noma'lum mahsulot",
      productImage: review.products?.image || null,
      date: review.created_at ? new Date(review.created_at).toISOString() : new Date().toISOString(),
      userId: review.user_id,
      productId: review.product_id,
      orderId: review.order_id,
      userName: review.user_name,
      createdAt: review.created_at
    };
  },

  // Customer: submit a review through the server (/api/reviews). The server
  // takes the author from the session, checks the purchase and stores it as
  // waiting for moderation. Throws with .code (login_required,
  // purchase_required, already_reviewed, invalid_*, CUSTOMER_CHANGED when the
  // session already belongs to somebody other than customerId).
  async submit({ customerId, productId, orderId, rating, comment, photoIds = [] }) {
    const res = await fetch('/api/reviews', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Ailem-Customer': customerId },
      body: JSON.stringify({ productId, orderId, rating, comment, photoIds })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.error || `reviews: ${res.status}`);
      err.code = json.error;
      err.status = res.status;
      throw err;
    }
    return this._mapOwnReview(json.review);
  },

  // Customer: upload one photo for a review of this product (server checks
  // the session, the right to review, size and real format). → { id, url }
  // Throws with .code (login_required, purchase_required, already_reviewed,
  // too_large, unsupported_type, too_many_photos, CUSTOMER_CHANGED, failed).
  async uploadPhoto(file, productId, customerId) {
    const form = new FormData();
    form.append('productId', productId);
    form.append('file', file);
    const res = await fetch('/api/review-photos', {
      method: 'POST', credentials: 'same-origin', headers: { 'X-Ailem-Customer': customerId }, body: form
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.error || `review-photos: ${res.status}`);
      err.code = json.error || (res.status === 413 ? 'too_large' : 'failed');
      err.status = res.status;
      throw err;
    }
    return json.photo;
  },

  // What the product page's review block shows this visitor (same rule as
  // POST /api/reviews): 'login' | 'can_write' | 'pending' | 'published' |
  // 'not_received'. Throws when the state is unknown (network / server).
  // customerId: whose page this is; 'login' when somebody else is signed in now.
  async getEligibility(productId, customerId) {
    const res = await fetch(`/api/reviews/eligibility?productId=${encodeURIComponent(productId)}`, {
      credentials: 'same-origin', cache: 'no-store', headers: { 'X-Ailem-Customer': customerId }
    });
    if (res.status === 409) return 'login';
    if (!res.ok) throw new Error(`reviews/eligibility: ${res.status}`);
    const { state } = await res.json();
    if (!['login', 'can_write', 'pending', 'published', 'not_received'].includes(state)) throw new Error('reviews/eligibility: bad state');
    return state;
  },

  // Customer: own reviews incl. those waiting for moderation ([] when signed
  // out). customerId: whose page this is; somebody else's session is refused.
  async getMine(customerId) {
    const res = await fetch('/api/me/reviews', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Ailem-Customer': customerId } });
    if (res.status === 401) return [];
    if (!res.ok) throw new Error(`me/reviews: ${res.status}`);
    const { reviews } = await res.json();
    return (reviews || []).map(r => this._mapOwnReview(r));
  },

  _mapOwnReview(r) {
    return {
      ...r,
      productName: r.product_name || "Noma'lum mahsulot",
      productImage: r.product_image || null,
      date: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
      userId: r.user_id,
      productId: r.product_id,
      orderId: r.order_id,
      userName: r.user_name,
      createdAt: r.created_at
    };
  },

  // Approve / delete a review (admins). The server function changes the
  // review and writes the «Audit tarixi» row in one transaction.
  // → 'ok' | 'already_approved' (approve) | 'not_found' | 'forbidden'
  async approve(id) {
    const { data, error } = await supabase.rpc('admin_approve_review', { p_review_id: id });
    if (error) throw error;
    return data?.result || 'failed';
  },

  async delete(id) {
    const { data, error } = await supabase.rpc('admin_delete_review', { p_review_id: id });
    if (error) throw error;
    return data?.result || 'failed';
  }
};
