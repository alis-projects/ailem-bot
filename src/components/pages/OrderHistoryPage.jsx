import { useContext } from 'react';
import { t } from "../../utils/translation-fallback";
import { Package, ChevronLeft } from 'lucide-react';
import { useOrders } from '../../hooks/useOrders';
import CustomerChanged from '../common/CustomerChanged';
import { formatPrice, formatDate, getStatusColor } from '../../utils/helpers';
import { UserContext } from '../../context/UserContext';
import { CatalogContext } from '../../context/CatalogContext';
import { itemProductId, RECEIVED_STATUSES } from '../../utils/myReviews';

const OrderHistoryPage = ({ onNavigate }) => {
  const { user } = useContext(UserContext);
  const { reviews } = useContext(CatalogContext);
  const { getUserOrders, customerChanged } = useOrders();
  const userOrders = getUserOrders();

  // Get user's reviews
  const userReviews = reviews?.filter(review => (review.user_id || review.userId) === user.id) || [];

  return (
    <div className="pb-20 lg:pb-8 pt-16 bg-gray-50 min-h-screen">
      {/* Header */}
      <div className="bg-white p-4 border-b border-gray-200 sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button
            onClick={() => onNavigate('profile')}
            className="p-1 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <ChevronLeft className="w-6 h-6 text-gray-700" />
          </button>
          <h1 className="text-xl font-bold text-gray-900">{t('orders.orderHistory')}</h1>
        </div>
      </div>

      {/* Content */}
      <div className="p-4">
        {customerChanged ? <CustomerChanged onNavigate={onNavigate} /> : userOrders.length === 0 ? (
          <div className="bg-white rounded-xl p-12 text-center">
            <Package className="w-20 h-20 text-gray-300 mx-auto mb-4" />
            <h3 className="text-lg font-semibold text-gray-800 mb-2">{t('orders.empty')}</h3>
            <button
              onClick={() => onNavigate('shop')}
              className="bg-accent text-white px-6 py-3 rounded-lg font-semibold hover:bg-red-700 transition-colors"
            >
              {t('nav.shop') || 'Start Shopping'}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {userOrders.map((order) => {
              // Check if all items in this order have been reviewed
              // old (id / name) and new (productId / productName) item formats
              const hasUnreviewedItems = (order.items || []).some(item =>
                itemProductId(item) && !userReviews.some(review =>
                  String(review.product_id || review.productId) === itemProductId(item)
                )
              );

              return (
                <OrderCard
                  key={order.id}
                  order={order}
                  onViewDetails={() => onNavigate('orderDetails', { orderId: order.id })}
                  onWriteReview={() => onNavigate('myReviews')}
                  hasUnreviewedItems={hasUnreviewedItems}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

const OrderCard = ({ order, onViewDetails, onWriteReview, hasUnreviewedItems }) => {
  
  return (
    <div className="bg-white rounded-xl p-4 shadow-sm">
      {/* Header */}
      <div className="flex justify-between items-start mb-3">
        <div>
          <p className="font-semibold text-gray-900">{t('orders.orderNumber')} {order.id}</p>
          <p className="text-xs text-gray-500 mt-0.5">{formatDate(order.date)}</p>
        </div>
        <span
          className={`text-xs font-semibold px-3 py-1 rounded-full ${getStatusColor(
            order.status
          )}`}
        >
          {t(`orders.${order.status}`) || order.status.toUpperCase()}
        </span>
      </div>

      {/* Items Preview */}
      <div className="mb-3">
        {order.items.slice(0, 2).map((item, index) => (
          <div
            key={index}
            className="flex items-center gap-3 py-2"
          >
            <img
              src={item.image}
              alt={item.name}
              className="w-12 h-12 object-cover rounded-lg"
            />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 truncate">
                {item.name}
              </p>
              <p className="text-xs text-gray-500">
                Qty: {item.quantity}
              </p>
            </div>
            <p className="text-sm font-semibold text-gray-900">
              {formatPrice(item.price * item.quantity)}
            </p>
          </div>
        ))}
        {order.items.length > 2 && (
          <p className="text-xs text-gray-500 mt-2">
            +{order.items.length - 2} ta boshqa mahsulot
          </p>
        )}
      </div>

      {/* Footer */}
      <div className="pt-3 border-t border-gray-200 space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-gray-500 mb-1">{t('orders.total')}</p>
            <p className="text-lg font-bold text-gray-900">{formatPrice(order.total)}</p>
          </div>
          <button
            onClick={onViewDetails}
            className="bg-gray-100 text-gray-900 px-4 py-2 rounded-lg text-sm font-semibold hover:bg-gray-200 transition-colors"
          >
            {t('orders.viewDetails')}
          </button>
        </div>

        {/* Review Button for Delivered Orders with Unreviewed Items */}
        {RECEIVED_STATUSES.includes(order.status) && hasUnreviewedItems && (
          <button
            onClick={onWriteReview}
            className="w-full bg-accent text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-red-700 transition-colors"
          >
            {t('myReviews.writeReview')}
          </button>
        )}
      </div>
    </div>
  );
};

export default OrderHistoryPage;
