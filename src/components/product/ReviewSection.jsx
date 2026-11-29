import { useState, useContext } from 'react';
import { t } from "../../utils/translation-fallback";
import { Star } from 'lucide-react';
import { formatDate } from '../../utils/helpers';
import { UserContext } from '../../context/UserContext';
import { AdminContext } from '../../context/AdminContext';

const ReviewSection = ({ product }) => {
  const { user } = useContext(UserContext);
  const { orders, addReview } = useContext(AdminContext);
  const [showForm, setShowForm] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');

  const approvedReviews = product.reviews?.filter(r => r.approved) || [];

  // Check if user has purchased this product
  const hasPurchased = orders?.some(order =>
    order.userId === user.id &&
    order.status === 'approved' &&
    order.items.some(item => item.productId === product.id)
  ) || false;

  const handleSubmitReview = async (e) => {
    e.preventDefault();

    if (!hasPurchased) {
      alert(t('reviews.purchaseRequired') || 'You can only review products you have purchased.');
      return;
    }

    const newReview = {
      userId: user.id,
      userName: user.name,
      rating,
      comment,
      date: new Date().toISOString().split('T')[0]
    };

    try {
      await addReview(product.id, newReview);
    } catch (error) {
      alert({
        login_required: 'Iltimos, tizimga kiring',
        purchase_required: t('reviews.purchaseRequired') || 'You can only review products you have purchased.',
        already_reviewed: 'Bu mahsulotga sharh yozgansiz',
        invalid_comment: 'Sharh kamida 10 ta belgi bo\'lishi kerak'
      }[error?.code] || 'Sharh yuborilmadi. Qayta urinib ko\'ring.');
      return;
    }

    // Reset form
    setComment('');
    setRating(5);
    setShowForm(false);

    alert(t('reviews.thankYou') || 'Review submitted! It will appear after admin approval.');
  };

  return (
    <div className="bg-white p-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold">{t('reviews.title')} ({approvedReviews.length})</h2>
        {hasPurchased ? (
          <button
            onClick={() => setShowForm(!showForm)}
            className="text-accent font-semibold hover:underline"
          >
            {showForm ? t('common.cancel') : t('reviews.writeReview')}
          </button>
        ) : (
          <span className="text-sm text-gray-500">{t('reviews.purchaseToReview') || 'Purchase to review'}</span>
        )}
      </div>

      {/* Review Form */}
      {showForm && hasPurchased && (
        <form onSubmit={handleSubmitReview} className="mb-6 p-4 bg-gray-50 rounded-lg">
          <div className="mb-4">
            <label className="block text-sm font-semibold mb-2">{t('reviews.rating')}</label>
            <div className="flex gap-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setRating(star)}
                  className="focus:outline-none"
                >
                  <Star
                    className={`w-8 h-8 ${
                      star <= rating
                        ? 'fill-warning text-warning'
                        : 'text-gray-300'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="mb-4">
            <label className="block text-sm font-semibold mb-2">{t('reviews.comment')}</label>
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              required
              rows="4"
              placeholder={t('reviews.placeholder') || 'Share your experience with this product...'}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          {/* Photos are added on the «Sharh yozish» page (uploaded through the server) */}

          <button
            type="submit"
            className="w-full bg-accent text-white py-2 rounded-lg font-semibold hover:bg-red-700 transition-colors"
          >
            {t('reviews.submit')}
          </button>
        </form>
      )}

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
                        ✓ Verified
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
                      alt={`Review image ${index + 1}`}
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
