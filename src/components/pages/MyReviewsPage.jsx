import { useContext } from 'react';
import { t } from "../../utils/translation-fallback";
import { ChevronLeft, Star, Package, Clock, CheckCircle } from 'lucide-react';
import { UserContext } from '../../context/UserContext';
import { useOrders } from '../../hooks/useOrders';
import CustomerChanged from '../common/CustomerChanged';
import { CatalogContext } from '../../context/CatalogContext';
import { formatDate } from '../../utils/helpers';
import { buildMyReviews, RECEIVED_STATUSES } from '../../utils/myReviews';

// Three separate groups (Sharhlar audit items 2 and 5):
//   «Sharh yozish mumkin» — received products without a review yet
//   «Moderatsiyada»       — own reviews the admin has not approved yet
//   «E'lon qilingan»      — own approved reviews (visible in the shop)
const MyReviewsPage = ({ onNavigate }) => {
  const { user } = useContext(UserContext);
  const { getUserOrders, customerChanged } = useOrders();
  const { reviews, products } = useContext(CatalogContext);
  const userOrders = getUserOrders();
  const receivedOrders = userOrders.filter(order => RECEIVED_STATUSES.includes(order.status));

  const { toWrite, pending, published } = buildMyReviews({ orders: userOrders, reviews, userId: user?.id, products });
  const nothingYet = toWrite.length === 0 && pending.length === 0 && published.length === 0;

  return (
    <div className="pb-20 pt-16 bg-gray-50 min-h-screen">
      {/* Header */}
      <div className="bg-white p-4 border-b border-gray-200 sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button
            onClick={() => onNavigate('profile')}
            className="p-1 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <ChevronLeft className="w-6 h-6 text-gray-700" />
          </button>
          <h1 className="text-xl font-bold text-gray-900">{t('myReviews.title')}</h1>
        </div>
      </div>

      <div className="p-4 space-y-6">
        {customerChanged && <CustomerChanged onNavigate={onNavigate} />}
        {toWrite.length > 0 && (
          <section data-group="to-write">
            <h2 className="text-lg font-bold text-gray-900 mb-3">
              {t('myReviews.toWrite')} ({toWrite.length})
            </h2>
            <div className="space-y-3">
              {toWrite.map((item) => (
                <ToWriteCard
                  key={item.productId}
                  item={item}
                  onWriteReview={() => onNavigate('writeReview', {
                    productId: item.productId,
                    // order number for the form; the server picks the delivered order itself
                    orderId: item.orderNumber,
                    productName: item.name,
                    productImage: item.image
                  })}
                />
              ))}
            </div>
          </section>
        )}

        {pending.length > 0 && (
          <section data-group="pending">
            <h2 className="text-lg font-bold text-gray-900 mb-1">
              {t('myReviews.pending')} ({pending.length})
            </h2>
            <p className="text-sm text-gray-500 mb-3">{t('myReviews.pendingHint')}</p>
            <div className="space-y-3">
              {pending.map((review) => <ReviewCard key={review.id} review={review} status="pending" />)}
            </div>
          </section>
        )}

        {published.length > 0 && (
          <section data-group="published">
            <h2 className="text-lg font-bold text-gray-900 mb-3">
              {t('myReviews.approved')} ({published.length})
            </h2>
            <div className="space-y-3">
              {published.map((review) => <ReviewCard key={review.id} review={review} status="published" />)}
            </div>
          </section>
        )}

        {nothingYet && receivedOrders.length > 0 && (
          <div className="bg-white rounded-xl p-12 text-center">
            <Star className="w-16 h-16 text-gray-300 mx-auto mb-3" />
            <p className="text-gray-500">{t('myReviews.empty')}</p>
          </div>
        )}

        {!customerChanged && receivedOrders.length === 0 && pending.length === 0 && published.length === 0 && (
          <div className="bg-white rounded-xl p-12 text-center">
            <Package className="w-16 h-16 text-gray-300 mx-auto mb-3" />
            <p className="text-gray-500 mb-2">Yetkazilgan buyurtmalar yo'q</p>
            <p className="text-sm text-gray-400 mb-6">
              Buyurtmalaringiz yetkazilgandan so'ng sharh yozishingiz mumkin
            </p>
            <button
              onClick={() => onNavigate('shop')}
              className="bg-accent text-white px-6 py-3 rounded-lg font-semibold hover:bg-red-700 transition-colors"
            >
              Xarid qilish
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

// product picture as a CSS background (Telegram long-press protection)
const Thumb = ({ image }) => (
  <div
    className="w-16 h-16 rounded-lg bg-gray-100 flex-shrink-0"
    style={image ? { backgroundImage: `url(${image})`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}
  />
);

const ToWriteCard = ({ item, onWriteReview }) => (
  <div className="bg-white rounded-xl p-4 shadow-sm">
    <div className="flex gap-3">
      <Thumb image={item.image} />
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-gray-900 mb-1">{item.name || t('myReviews.unnamedProduct')}</p>
        {item.orderNumber && <p className="text-xs text-gray-500">{t('myReviews.order')} #{item.orderNumber}</p>}
      </div>
    </div>
    <button
      onClick={onWriteReview}
      className="w-full mt-3 bg-accent text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-red-700 transition-colors"
    >
      {t('myReviews.writeReview')}
    </button>
  </div>
);

const ReviewCard = ({ review, status }) => (
  <div className="bg-white rounded-xl p-4 shadow-sm" data-status={status}>
    <div className="flex gap-3 mb-3">
      <Thumb image={review.image} />
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-gray-900 mb-1">{review.name || t('myReviews.unnamedProduct')}</p>
        <div className="flex items-center gap-1 mb-1">
          {[1, 2, 3, 4, 5].map((star) => (
            <Star
              key={star}
              className={`w-4 h-4 ${star <= review.rating ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'}`}
            />
          ))}
        </div>
        <p className="text-xs text-gray-500">{formatDate(review.date)}</p>
      </div>
      {status === 'pending' ? (
        <span className="self-start inline-flex items-center gap-1 bg-amber-50 text-amber-700 px-2 py-1 rounded text-xs font-semibold whitespace-nowrap">
          <Clock className="w-3 h-3" /> {t('myReviews.pendingBadge')}
        </span>
      ) : (
        <span className="self-start inline-flex items-center gap-1 bg-green-50 text-green-700 px-2 py-1 rounded text-xs font-semibold whitespace-nowrap">
          <CheckCircle className="w-3 h-3" /> {t('myReviews.publishedBadge')}
        </span>
      )}
    </div>
    <p className="text-sm text-gray-700 whitespace-pre-line">{review.comment}</p>
    {/* own photos: served to the author by /api/review-photos (session cookie) */}
    {Array.isArray(review.images) && review.images.length > 0 && (
      <div className="grid grid-cols-4 gap-2 mt-2" data-own-photos>
        {review.images.map((img, index) => (
          <img key={img} src={img} alt={`Sharh rasmi ${index + 1}`} className="w-full h-16 object-cover rounded-lg" />
        ))}
      </div>
    )}
    {review.verified && (
      <div className="mt-2 inline-flex items-center gap-1 bg-green-50 text-green-700 px-2 py-1 rounded text-xs font-semibold">
        ✓ {t('myReviews.verified')}
      </div>
    )}
  </div>
);

export default MyReviewsPage;
