import { useState, useEffect, useContext } from 'react';
import { t } from "../../utils/translation-fallback";
import { Star, Clock, CheckCircle, LogIn, Package } from 'lucide-react';
import { formatDate } from '../../utils/helpers';
import { UserContext } from '../../context/UserContext';
import { reviewsAPI } from '../../services/api';

// What the review block tells this visitor (Sharhlar audit item 6). The state
// comes from the server — the same check POST /api/reviews makes:
//   login        → offer to sign in
//   can_write    → «Sharh yozish» (opens the review page, photos included)
//   pending      → «Moderatsiyada»
//   published    → «E'lon qilingan»
//   not_received → a review is possible after the product is received
// While the state is unknown (loading / error) nothing is claimed.
function useReviewState(productId, user) {
  const isGuest = !user || user.isGuest !== false;
  const [state, setState] = useState(isGuest ? 'login' : null);
  useEffect(() => {
    if (isGuest) { setState('login'); return undefined; }
    if (!productId) return undefined;
    let active = true;
    setState(null);
    reviewsAPI.getEligibility(productId, user.id)
      .then(s => { if (active) setState(s); })
      .catch(() => { if (active) setState(null); });
    return () => { active = false; };
  }, [productId, isGuest, user?.id]);
  return state;
}

const ReviewHint = ({ state, product, onNavigate }) => {
  if (state === 'login') {
    return (
      <div className="mb-4 p-3 bg-gray-50 rounded-lg flex items-center justify-between gap-3" data-review-state="login">
        <p className="text-sm text-gray-600">{t('reviews.loginToReview')}</p>
        <button
          onClick={() => onNavigate?.('login', { returnTo: `product/${product.id}` })}
          className="inline-flex items-center gap-1 text-accent font-semibold hover:underline whitespace-nowrap"
        >
          <LogIn className="w-4 h-4" /> {t('reviews.login')}
        </button>
      </div>
    );
  }
  if (state === 'can_write') {
    return (
      <div className="mb-4" data-review-state="can_write">
        <button
          onClick={() => onNavigate?.('writeReview', { productId: product.id, productName: product.name, productImage: product.image })}
          className="w-full bg-accent text-white py-2 rounded-xl font-semibold hover:bg-red-700 transition-colors"
        >
          {t('reviews.writeReview')}
        </button>
      </div>
    );
  }
  if (state === 'pending') {
    return (
      <div className="mb-4 p-3 bg-amber-50 rounded-lg flex items-start gap-2 text-amber-800" data-review-state="pending">
        <Clock className="w-4 h-4 mt-0.5 flex-shrink-0" />
        <div>
          <p className="text-sm font-semibold">{t('reviews.yourReviewPending')}</p>
          <p className="text-xs">{t('reviews.pendingHint')}</p>
        </div>
      </div>
    );
  }
  if (state === 'published') {
    return (
      <div className="mb-4 p-3 bg-green-50 rounded-lg flex items-center gap-2 text-green-800" data-review-state="published">
        <CheckCircle className="w-4 h-4 flex-shrink-0" />
        <p className="text-sm font-semibold">{t('reviews.yourReviewPublished')}</p>
      </div>
    );
  }
  if (state === 'not_received') {
    return (
      <div className="mb-4 p-3 bg-gray-50 rounded-lg flex items-start gap-2 text-gray-600" data-review-state="not_received">
        <Package className="w-4 h-4 mt-0.5 flex-shrink-0" />
        <p className="text-sm">{t('reviews.afterReceiving')}</p>
      </div>
    );
  }
  return null;
};

const ReviewSection = ({ product, onNavigate }) => {
  const { user } = useContext(UserContext);
  const state = useReviewState(product?.id, user);
  const approvedReviews = product.reviews?.filter(r => r.approved) || [];

  return (
    <div className="bg-white p-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold">{t('reviews.title')} ({approvedReviews.length})</h2>
      </div>

      <ReviewHint state={state} product={product} onNavigate={onNavigate} />

      {/* Reviews List */}
      <div className="space-y-4 lg:grid lg:grid-cols-2 lg:gap-6 lg:space-y-0">
        {approvedReviews.length === 0 ? (
          <p className="text-gray-500 text-center py-8">
            {t('reviews.beFirst') || 'No reviews yet. Be the first to review this product!'}
          </p>
        ) : (
          approvedReviews.map((review) => (
            <div key={review.id} className="border-b border-gray-200 pb-4 last:border-b-0">
              <div className="flex items-start justify-between mb-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="font-semibold">{review.userName}</h4>
                    {review.verified && (
                      <span className="inline-flex items-center gap-1 bg-green-50 text-green-700 px-2 py-0.5 rounded text-xs font-semibold">
                        ✓ {t('myReviews.verified')}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 mt-1">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Star
                        key={star}
                        className={`w-4 h-4 ${
                          star <= review.rating
                            ? 'fill-warning text-warning'
                            : 'text-gray-300'
                        }`}
                      />
                    ))}
                  </div>
                </div>
                <span className="text-sm text-gray-500">{formatDate(review.date)}</span>
              </div>
              <p className="text-gray-700 mb-3">{review.comment}</p>

              {/* Review Images */}
              {review.images && review.images.length > 0 && (
                <div className="grid grid-cols-4 gap-2 mt-3">
                  {review.images.map((img, index) => (
                    <img
                      key={index}
                      src={img}
                      alt={`Sharh rasmi ${index + 1}`}
                      className="w-full h-20 object-cover rounded-lg cursor-pointer hover:opacity-80"
                      onClick={() => window.open(img, '_blank')}
                    />
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default ReviewSection;
