import { useState, useContext, useEffect, useRef } from 'react';
import { t } from "../../utils/translation-fallback";
import { CreditCard, ArrowLeft, Loader } from 'lucide-react';
import { formatPrice, saveToLocalStorage, loadFromLocalStorage, removeFromLocalStorage } from '../../utils/helpers';
import { useCart } from '../../hooks/useCart';
import { UserContext } from '../../context/UserContext';
import { useToast } from '../../context/ToastContext';
import { checkoutAPI, buildCheckoutRequest, checkoutCustomer } from '../../services/api';

import { useCartQuote, CALCULATING_LABEL } from '../../hooks/useCartQuote';
import { generatePaymeLink } from '../../services/payme';
import { statusReturnUrl } from '../../utils/orderStatusToken';
import { deliveryFeeLabel, deliveryFeeNote } from '../../utils/deliveryCharge';

// Errors the buyer fixes in the cart: sold out, or the product/variant is no
// longer on sale (hidden or removed after it was added to the cart)
const CART_FIX_CODES = new Set(['OUT_OF_STOCK', 'PRODUCT_UNAVAILABLE', 'VARIANT_UNAVAILABLE']);
// The session has ended or already belongs to another customer. An earlier try
// may have stored the order, so the attempt is kept for its own customer.
const SIGN_IN_CODES = new Set(['SESSION_REQUIRED', 'CUSTOMER_CHANGED']);
// Same as the unpaid bonus reservation in add-order-bonus-reservation.sql.
const CHECKOUT_ATTEMPT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// The server says only WHICH line is unavailable (details.index, same order
// as the cart lines sent). The name comes from the buyer's own cart.
function checkoutErrorMessage(e, cartItems) {
  if (e?.code === 'PRODUCT_UNAVAILABLE') {
    const name = cartItems?.[e.details?.index]?.name;
    return name
      ? `«${name}» endi mavjud emas. Uni savatdan olib tashlang`
      : (e.message || "Savatdagi mahsulotlardan biri endi mavjud emas");
  }
  return e?.message || 'Xatolik';
}

// the full order quote (app/api/orders, mode quote) for the payment page
const fetchOrderQuote = (request, opts) => checkoutAPI.quote(request, opts);

// A request can commit even if its response never arrives. Keep its key and
// confirmed total before sending it, without storing another copy of contacts.
function unresolvedPayment(checkoutData) {
  const saved = loadFromLocalStorage('pendingPayment');
  if (!saved?.orderId && typeof saved?.attemptKey === 'string' && Number.isFinite(saved.expectedTotal)
      && (!checkoutData?.attemptKey || checkoutData.attemptKey === saved.attemptKey)) {
    return saved;
  }
  return null;
}

function forgetAttempt(attemptKey) {
  const saved = loadFromLocalStorage('pendingPayment');
  if (!saved?.orderId && saved?.attemptKey === attemptKey) removeFromLocalStorage('pendingPayment');
}

function attemptTimeLeft(attempt) {
  const age = Date.now() - attempt.timestamp;
  return age >= 0 ? CHECKOUT_ATTEMPT_MAX_AGE_MS - age : 0;
}

const BackToCart = ({ children, onNavigate }) => (
  <div className="flex flex-col items-center justify-center h-screen">
    <p className="text-xl text-gray-500 mb-4">{children}</p>
    <button onClick={() => onNavigate('cart')} className="text-accent font-semibold hover:underline">
      {t('payment.backToCart')}
    </button>
  </div>
);

// checkoutData (address, bonus choice, attempt) belongs to the customer who
// filled in the checkout. After a sign-in as somebody else it is not used; it
// stays saved, so an unfinished attempt is still there for its own customer.
const PaymentPage = ({ checkoutData, onNavigate }) => {
  const { user } = useContext(UserContext);
  const customerId = checkoutCustomer(user);
  if (!checkoutData || (user && checkoutData.customerId !== customerId)) {
    return <BackToCart onNavigate={onNavigate}>{t('payment.noCheckoutData')}</BackToCart>;
  }
  return <CustomerPayment key={customerId} checkoutData={checkoutData} onNavigate={onNavigate} />;
};

const CustomerPayment = ({ checkoutData, onNavigate }) => {
  const { cartItems } = useCart();
  const { user } = useContext(UserContext);
  const toast = useToast();
  const [retryAttempt, setRetryAttempt] = useState(() => unresolvedPayment(checkoutData));
  const [expiredAttempt, setExpiredAttempt] = useState(null);
  const attemptKeyRef = useRef(retryAttempt?.attemptKey ?? checkoutData?.attemptKey);
  const paymentInFlight = useRef(false);
  const retryExpired = retryAttempt && (expiredAttempt === retryAttempt || attemptTimeLeft(retryAttempt) <= 0);

  useEffect(() => {
    if (!retryAttempt || retryExpired) return;
    const timer = setTimeout(() => setExpiredAttempt(retryAttempt), attemptTimeLeft(retryAttempt));
    return () => clearTimeout(timer);
  }, [retryAttempt, retryExpired]);

  // Amounts shown and charged come from the server (app/api/orders), priced
  // from live catalog data — never from checkoutData's client-side numbers.
  //
  // The quote belongs to ONE request: the current cart lines, the signed-in
  // user (scope) and the checkout data. When any of them changes the old
  // amount is hidden at once and Payme stays locked until the answer to the
  // latest request arrives (useCartQuote ignores older answers).
  const checkoutRequest = (checkoutData && !retryExpired && user?.id && cartItems.length > 0)
    ? buildCheckoutRequest(user, cartItems, checkoutData)
    : null;
  const live = useCartQuote(checkoutRequest, { scope: user?.id ?? null, fetchQuote: fetchOrderQuote });
  // Results of «create» (a new total or an error) belong to the quote RUN the
  // buyer paid from. Any change of the request starts a new run, so they are
  // dropped for good — also when the cart goes back to an earlier content
  // (2 → 3 → 2): then Payme waits for that new run's own answer.
  const [createResult, setCreateResult] = useState({ run: null, quote: null, error: null });
  const fromCreate = createResult.run !== null && createResult.run === live.run;
  const quote = fromCreate ? (createResult.quote ?? null) : live.quote;
  const quoteFailure = fromCreate ? createResult.error : live.error;
  const pending = !fromCreate && live.pending;
  const quoteError = quoteFailure ? checkoutErrorMessage(quoteFailure, cartItems) : null;
  const signInRequired = SIGN_IN_CODES.has(quoteFailure?.code);
  const needsCheckout = CART_FIX_CODES.has(quoteFailure?.code) || quoteFailure?.code === 'CHECKOUT_ATTEMPT_CONFLICT';

  // The amount the buyer agreed to: the total they saw on the checkout page.
  // If the server total differs (prices, stock, bonus, tariff or the cart
  // changed), the new total is shown and payment waits until the buyer
  // confirms it.
  const [confirmedTotal, setConfirmedTotal] = useState(
    retryAttempt?.expectedTotal ?? (Number.isFinite(checkoutData?.quotedTotal) ? checkoutData.quotedTotal : null)
  );
  // no checkout amount to compare with (old navigation state): the buyer
  // agrees to the first amount shown here by pressing the pay button
  useEffect(() => {
    if (quote && confirmedTotal === null) setConfirmedTotal(quote.total);
  }, [quote, confirmedTotal]);

  // Check if user just returned from a payment and redirect to status page
  useEffect(() => {
    const pendingPayment = loadFromLocalStorage('pendingPayment');

    // Only the customer who started it. A record that does not say who that is
    // waits for the server's word (GlobalEffects).
    if (pendingPayment?.orderId && cartItems.length === 0 && user
        && pendingPayment.customerId === checkoutCustomer(user) && pendingPayment.openedBy !== checkoutCustomer(user)) {
      const { orderId, paymentMethod, timestamp } = pendingPayment;

      // Only redirect if payment was initiated recently (within 1 hour)
      const oneHourAgo = Date.now() - 60 * 60 * 1000;
      if (timestamp > oneHourAgo) {
        removeFromLocalStorage('pendingPayment');
        onNavigate('paymentStatus', { orderId, paymentMethod });
      } else {
        removeFromLocalStorage('pendingPayment');
      }
    }
  }, [cartItems.length, user, onNavigate]);

  const [processingPayment, setProcessingPayment] = useState(false);

  // Handler for Payme payment
  const totalChanged = Boolean(quote) && confirmedTotal !== null && quote.total !== confirmedTotal;
  const canPay = !pending && Boolean(quote) && confirmedTotal !== null && !totalChanged;

  const handlePaymePayment = async () => {
    if (!checkoutRequest || paymentInFlight.current || pending || (!canPay && !retryAttempt)) return;
    if (retryAttempt && attemptTimeLeft(retryAttempt) <= 0) {
      setExpiredAttempt(retryAttempt);
      return;
    }

    const sentRun = live.run;
    const sentRequest = checkoutRequest;
    const attemptKey = attemptKeyRef.current ?? crypto.randomUUID();
    attemptKeyRef.current = attemptKey;
    const attempt = retryAttempt ?? { attemptKey, expectedTotal: confirmedTotal, timestamp: Date.now() };

    paymentInFlight.current = true;
    setProcessingPayment(true);
    saveToLocalStorage('pendingPayment', attempt);
    try {

      // The server prices and stores the order; it refuses (409) if the
      // amount shown here is no longer the amount it would charge.
      let order;
      try {
        // expectedTotal = the amount the buyer confirmed; the server re-prices
        // and refuses (TOTAL_MISMATCH) if it would charge anything else
        order = await checkoutAPI.create(sentRequest, attempt.expectedTotal, { attemptKey });
      } catch (e) {
        if (e.code === 'TOTAL_MISMATCH' && e.quote) {
          // The server found no committed attempt and returned a new total.
          forgetAttempt(attemptKey);
          setRetryAttempt(null);
          setCreateResult({ run: sentRun, quote: e.quote, error: null });
          return;
        }
        // Session expired or changed, sold out / unavailable meanwhile (the buyer edits
        // the cart) or the pickup tariff removed: no order was stored
        if (
          SIGN_IN_CODES.has(e.code) || CART_FIX_CODES.has(e.code) ||
          e.code === 'DELIVERY_RATE_UNAVAILABLE' || e.code === 'CHECKOUT_ATTEMPT_CONFLICT'
        ) {
          if (!SIGN_IN_CODES.has(e.code)) forgetAttempt(attemptKey);
          setRetryAttempt(null);
          setCreateResult({ run: sentRun, quote: null, error: e });
          return;
        }
        throw e;
      }
      const orderId = order.orderNumber;
      const paymeOrderId = order.paymeOrderId;
      // the buyer's proof for the status page (also after Payme, in any browser)
      const statusToken = order.statusToken || null;

      const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.ailem.uz';
      // Old servers can omit status during a rollback. Their create response
      // represents a new pending order.
      const payWithPayme = order.status === undefined || order.status === 'pending';
      const paymentUrl = payWithPayme ? generatePaymeLink({
        orderId: paymeOrderId,
        amount: order.total,
        description: `Order #${orderId} - ${cartItems.length} items`,
        account: {
          order_id: paymeOrderId
        },
        // The status token stays in the URL fragment, out of server logs.
        returnUrl: statusReturnUrl(appUrl, orderId, statusToken)
      }) : null;

      // Store pending payment info
      saveToLocalStorage('pendingPayment', {
        ...attempt,
        orderId,
        paymentMethod: 'payme',
        statusToken,
        // Once the order is paid, these lines leave the cart of the customer who
        // sent it (null: a guest), even if somebody else is signed in by then.
        customerId: sentRequest.customerId ?? null,
        items: sentRequest.items,
        timestamp: Date.now()
      });

      if (payWithPayme) window.location.href = paymentUrl;
      else onNavigate('paymentStatus', { orderId, paymentMethod: 'payme' });
    } catch (error) {
      console.error('Payment failed:', error);
      setRetryAttempt(attempt);
      toast.error(t('payment.startFailed'));
    } finally {
      paymentInFlight.current = false;
      setProcessingPayment(false);
    }
  };


  if (retryExpired) {
    return <BackToCart onNavigate={onNavigate}>{"To'lovga urinish muddati tugadi. Buyurtmani qayta rasmiylashtiring."}</BackToCart>;
  }

  if (retryAttempt) {
    return (
      <div className="p-4 max-w-lg mx-auto space-y-4">
        <h2 className="text-2xl font-bold">{"To'lovni davom ettirish"}</h2>
        <p>Avval tasdiqlangan summa <strong>{formatPrice(retryAttempt.expectedTotal)}</strong></p>
        <button type="button" onClick={handlePaymePayment} disabled={processingPayment || pending || !checkoutRequest}
          className="w-full bg-accent text-white py-3 rounded-lg font-semibold disabled:opacity-50">
          {processingPayment ? t('payment.pleaseWait') : t('payment.tryAgain')}
        </button>
        <button type="button" onClick={() => onNavigate('cart')} className="w-full py-2 font-semibold">
          {t('payment.backToCart')}
        </button>
      </div>
    );
  }

  return (
    <div className="pb-32 pt-4">
      {/* Back button */}
      <div className="p-4 pb-0">
        <button
          onClick={() => onNavigate('checkout')}
          className="flex items-center gap-2 text-gray-600 hover:text-gray-900 transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
          <span className="font-medium">Orqaga</span>
        </button>
      </div>

      <div className="p-4 space-y-6">
        <h2 className="text-2xl font-bold">{t('payment.title')}</h2>

        {quoteError && (
          <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm">
            Buyurtmani hisoblab bo'lmadi: {quoteError}
            {signInRequired && (
              <button type="button" onClick={() => onNavigate('login')} className="block mt-2 font-semibold underline">
                Telegram orqali kirish
              </button>
            )}
            {needsCheckout && (
              <button type="button" onClick={() => onNavigate('cart')} className="block mt-2 font-semibold underline">
                Savatga qaytish
              </button>
            )}
          </div>
        )}
        {totalChanged && (
          <div role="alert" className="bg-yellow-50 border border-yellow-300 text-yellow-900 rounded-lg p-3 text-sm" data-total-changed>
            <p className="font-semibold">Buyurtma summasi o'zgardi</p>
            <p className="mt-1">
              Avval: <span className="line-through">{formatPrice(confirmedTotal)}</span>
              {' → '}Yangi: <strong>{formatPrice(quote.total)}</strong>
            </p>
            <p className="mt-1 text-xs">Narx, qoldiq, bonus yoki yetkazib berish tarifi yangilangan. To'lashdan oldin yangi summani tasdiqlang.</p>
            <button
              type="button"
              onClick={() => setConfirmedTotal(quote.total)}
              className="mt-2 w-full bg-accent text-white py-2 rounded-lg font-semibold hover:bg-red-700"
            >
              Yangi summani tasdiqlayman
            </button>
          </div>
        )}

        {/* Order Total */}
        <div className="bg-gradient-to-r from-accent to-red-700 text-white rounded-lg shadow-lg p-6 text-center">
          <p className="text-sm mb-2">{t('payment.totalAmount')}</p>
          <p className="text-4xl font-bold" data-testid="payment-total">{pending ? CALCULATING_LABEL : quote ? formatPrice(quote.total) : '…'}</p>
        </div>

        {/* Payme Payment Info */}
        <div className="bg-white rounded-lg shadow-md p-4">
          <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-accent" />
            {t('payment.payme')}
          </h3>
          <div className="bg-red-50 border-l-4 border-accent p-4 rounded">
            <p className="text-sm text-gray-700 mb-2">
              <strong className="text-accent">✅ {t('payment.securePayment')}</strong>
            </p>
            <ul className="text-sm text-gray-700 space-y-1 list-disc list-inside">
              <li>{t('payment.poweredByPayme')}</li>
              <li>{t('payment.supportsPayme')}</li>
              <li>{t('payment.secureGateway')}</li>
            </ul>
            <p className="text-sm text-gray-600 mt-3" dangerouslySetInnerHTML={{ __html: t('payment.clickButtonPayme') }} />
          </div>
        </div>

        {/* Order Summary */}
        <div className="bg-white rounded-lg shadow-md p-4">
          <h3 className="text-lg font-semibold mb-4">{t('payment.orderSummary')}</h3>

          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-600">{t('payment.subtotal')}</span>
              <span>{pending ? CALCULATING_LABEL : quote ? formatPrice(quote.subtotal) : '…'}</span>
            </div>

            {quote?.bonusDiscount > 0 && (
              <div className="flex justify-between text-success">
                <span>{t('payment.bonusDiscount')}</span>
                <span>-{formatPrice(quote.bonusDiscount)}</span>
              </div>
            )}

            <div className="flex justify-between">
              <span className="text-gray-600">{t('payment.delivery')} ({checkoutData.courier})</span>
              <span>{deliveryFeeLabel(checkoutData.courier) || (pending ? CALCULATING_LABEL : quote ? formatPrice(quote.deliveryFee) : '…')}</span>
            </div>
            {deliveryFeeNote(checkoutData.courier) && (
              <p className="text-xs text-gray-500" data-delivery-note>{deliveryFeeNote(checkoutData.courier)}</p>
            )}

            <div className="border-t border-gray-300 pt-2 mt-2">
              <div className="flex justify-between text-lg font-bold">
                <span>{t('payment.total')}</span>
                <span className="text-primary">{pending ? CALCULATING_LABEL : quote ? formatPrice(quote.total) : '…'}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sticky bottom payment button (replaces Telegram MainButton) */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 p-4 z-50">
        <div className="max-w-7xl mx-auto">
          <button
            data-testid="pay-button"
            onClick={handlePaymePayment}
            disabled={processingPayment || !canPay}
            className="w-full bg-accent text-white py-4 rounded-lg font-bold text-lg hover:bg-red-700 transition-colors disabled:opacity-50"
          >
            {processingPayment ? (
              <span className="flex items-center justify-center gap-2">
                <Loader className="w-5 h-5 animate-spin" />
                Yuklanmoqda...
              </span>
            ) : pending ? CALCULATING_LABEL : t('payment.payWithPayme')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default PaymentPage;
