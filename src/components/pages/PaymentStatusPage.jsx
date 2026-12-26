import { useState, useEffect, useContext } from 'react';
import { t } from "../../utils/translation-fallback";
import { CheckCircle, Loader, LogIn } from 'lucide-react';
import { checkoutCustomer, ordersAPI } from '../../services/api';
import { useCart } from '../../hooks/useCart';
import { UserContext } from '../../context/UserContext';
import { isPaidBy, isSomebodyElses } from '../../utils/ownPayment';

const MAX_CHECKS = 6;
const CHECK_DELAY_MS = 3000;

function PaymentStatusPage({ orderId, onNavigate, statusToken = null, ownPayment = null, ...props }) {
  const { user } = useContext(UserContext);
  if (!orderId) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6">
        <div className="bg-red-50 border border-red-200 rounded-lg p-6 max-w-md">
          <div className="text-center mb-4">
            <div className="text-6xl mb-2">❌</div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">
              {"To'lov havolasi noto'g'ri"}
            </h2>
          </div>
          <p className="text-gray-700 mb-4 text-center">
            {"Buyurtma raqami topilmadi. Iltimos, to'lov havolasini tekshiring."}
          </p>
          <button
            onClick={() => onNavigate('home')}
            className="w-full bg-accent text-white py-3 rounded-lg font-semibold hover:bg-red-700 transition"
          >
            {t('payment.backToHome')}
          </button>
        </div>
      </div>
    );
  }

  // What was read for one customer is not shown to the next one. The key that
  // came back with a customer's own payment is not used for somebody else.
  const customerId = user ? checkoutCustomer(user) : undefined;
  const othersPayment = Boolean(ownPayment?.customerId) && isSomebodyElses(ownPayment, customerId);
  return (
    <OrderPaymentStatus
      key={`${orderId} ${customerId}`}
      orderId={orderId}
      customerId={customerId}
      statusToken={othersPayment ? null : statusToken}
      ownPayment={ownPayment}
      onNavigate={onNavigate}
      {...props}
    />
  );
}

function OrderPaymentStatus({ orderId, customerId, paymentMethod, statusToken, ownPayment, onNavigate }) {
  const { clearPaidOrder } = useCart();
  const { user } = useContext(UserContext);
  const [status, setStatus] = useState('checking');
  const [order, setOrder] = useState(null);
  const [checkCount, setCheckCount] = useState(0);
  const [networkError, setNetworkError] = useState(false);

  const resetAndRetry = () => {
    setStatus('checking');
    setCheckCount(0);
    setNetworkError(false);
  };

  useEffect(() => {
    if (status !== 'checking' || customerId === undefined) return;

    let cancelled = false;
    let timer;

    async function check(attempt) {
      if (cancelled) return;

      try {
        const result = await ordersAPI.getSelfByRef(orderId, statusToken, customerId);
        if (cancelled) return;

        if (result.status === 'approved') {
          setOrder(result);
          setStatus('success');
          return;
        }

        if (result.status === 'rejected' || result.status === 'failed') {
          setOrder(result);
          setStatus('failed');
          return;
        }
      } catch (error) {
        if (cancelled) return;
        console.error('Failed to check order status:', error);
        setNetworkError(true);
      }

      setCheckCount(attempt);
      if (attempt === MAX_CHECKS) {
        setStatus('timeout');
      } else {
        timer = setTimeout(() => check(attempt + 1), CHECK_DELAY_MS);
      }
    }

    check(1);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [status, orderId, statusToken, customerId]);

  // Access to the order comes from the server. The paid lines leave the cart
  // only in the browser that started this payment, and only while the customer
  // who started it is shown; lines added since stay. If that customer signs in
  // here later, it happens then.
  useEffect(() => {
    if (status !== 'success' || !ownPayment) return;
    // the lines of an older record are not kept here; the server shows its owner the order
    const items = ownPayment.items ?? order.items;
    if (items && isPaidBy(ownPayment, customerId, order)) clearPaidOrder(orderId, items);
  }, [status, order, orderId, ownPayment, customerId, clearPaidOrder]);

  useEffect(() => {
    if (status !== 'success' || user?.isGuest || order?.access !== 'owner') return;
    const timer = setTimeout(() => onNavigate('orderDetails', { orderId }), 4000);
    return () => clearTimeout(timer);
  }, [status, user?.isGuest, order?.access, onNavigate, orderId]);

  if (status === 'checking') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-gradient-to-b from-blue-50 to-white">
        <Loader className="w-16 h-16 text-accent animate-spin mb-6" />
        <h2 className="text-2xl font-bold text-gray-900 mb-2">
          {t('payment.checkingStatus')}
        </h2>
        <p className="text-gray-600 text-center mb-4">
          {t('payment.pleaseWait')}
        </p>
        <p className="text-sm text-gray-500">
          {checkCount} / {MAX_CHECKS}
        </p>
        {networkError && (
          <p className="text-sm text-orange-500 mt-2">
            Tarmoq xatosi. Qayta urinish...
          </p>
        )}
      </div>
    );
  }

  if (status === 'failed') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6">
        <div className="bg-red-50 border border-red-200 rounded-lg p-6 max-w-md">
          <div className="text-center mb-4">
            <div className="text-6xl mb-2">❌</div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">
              {t('payment.failed')}
            </h2>
          </div>
          <p className="text-gray-700 mb-4 text-center">
            {t('payment.paymentCancelled')}
          </p>
          {order && (
            <div className="bg-white rounded-lg p-4 mb-4 text-sm">
              <div className="flex justify-between mb-2">
                <span className="text-gray-600">{t('payment.orderNumber')}:</span>
                <span className="font-semibold">{order.orderNumber || order.id}</span>
              </div>
              {order.access !== 'public' && order.total != null && (
                <div className="flex justify-between">
                  <span className="text-gray-600">{t('payment.amount')}:</span>
                  <span className="font-semibold">{order.total} so'm</span>
                </div>
              )}
            </div>
          )}
          <div className="space-y-3">
            <button
              onClick={() => onNavigate('cart')}
              className="w-full bg-accent text-white py-3 rounded-lg font-semibold hover:bg-red-700 transition"
            >
              {t('payment.backToCart')}
            </button>
            <button
              onClick={() => onNavigate('home')}
              className="w-full bg-gray-200 text-gray-900 py-3 rounded-lg font-semibold hover:bg-gray-300 transition"
            >
              {t('payment.backToHome')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'success') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-gradient-to-b from-green-50 to-white">
        <div className="bg-white rounded-full p-6 shadow-lg mb-6">
          <CheckCircle className="w-24 h-24 text-green-500" />
        </div>
        <h2 className="text-3xl font-bold text-gray-900 mb-2">
          {t('payment.successful')}
        </h2>
        <p className="text-gray-600 text-center mb-6">
          {t('payment.orderConfirmed')}
        </p>
        {order && (
          <div className="bg-white rounded-lg shadow-md p-6 max-w-md w-full">
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-600">{t('payment.orderNumber')}:</span>
                <span className="font-semibold">{order.orderNumber || order.id}</span>
              </div>
              {/* amount and method only for the buyer (session or status token) */}
              {order.access !== 'public' && (
                <>
                  <div className="flex justify-between">
                    <span className="text-gray-600">{t('payment.paymentMethod')}:</span>
                    <span className="font-semibold capitalize">{order.paymentMethod || paymentMethod}</span>
                  </div>
                  {order.total != null && (
                    <div className="flex justify-between">
                      <span className="text-gray-600">{t('payment.amount')}:</span>
                      <span className="font-semibold">{order.total} so'm</span>
                    </div>
                  )}
                </>
              )}
              <div className="flex justify-between">
                <span className="text-gray-600">{t('payment.status')}:</span>
                <span className="text-green-600 font-semibold">{t('payment.approved')}</span>
              </div>
            </div>
          </div>
        )}
        {user?.isGuest && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mt-6 max-w-md w-full">
            <h3 className="font-semibold text-blue-800 mb-2">Buyurtmani saqlang!</h3>
            <p className="text-sm text-blue-700 mb-3">
              Telegram orqali kiring va buyurtma tarixini ko'ring, bonus ball to'plang.
            </p>
            <button
              onClick={() => onNavigate('login', { returnTo: 'orderHistory' })}
              className="flex items-center justify-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg font-semibold hover:bg-blue-700 transition w-full"
            >
              <LogIn className="w-4 h-4" />
              Kirish
            </button>
          </div>
        )}
        {!user?.isGuest && (
          <p className="text-sm text-gray-500 mt-6">
            {t('payment.redirecting')}
          </p>
        )}
      </div>
    );
  }

  if (status === 'timeout') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6">
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-6 max-w-md">
          <div className="text-center mb-4">
            <div className="text-6xl mb-2">⏳</div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">
              {"To'lov tekshirilmoqda"}
            </h2>
          </div>
          <p className="text-gray-700 mb-4 text-center">
            {"To'lovni tasdiqlash odatdagidan ko'proq vaqt olyapti."}
          </p>
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
            <p className="text-sm text-gray-700 mb-2">
              <strong>📱 To'lov tasdiqlanishi kutilmoqda</strong>
            </p>
            <p className="text-sm text-gray-600">
              To'lov tasdiqlanganda bildirishnoma olasiz.
            </p>
          </div>
          <p className="text-sm text-gray-600 mb-6 text-center">
            Buyurtma holati avtomatik yangilanadi. Uni buyurtmalar sahifasida ham tekshirishingiz mumkin.
          </p>
          <div className="space-y-3">
            <button
              onClick={resetAndRetry}
              className="w-full bg-accent text-white py-3 rounded-lg font-semibold hover:bg-red-700 transition"
            >
              {t('payment.tryAgain')}
            </button>
            <button
              onClick={() => onNavigate('orderHistory')}
              className="w-full bg-gray-200 text-gray-900 py-3 rounded-lg font-semibold hover:bg-gray-300 transition"
            >
              Buyurtmalarim
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

export default PaymentStatusPage;
