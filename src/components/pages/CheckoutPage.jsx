import { useState, useContext, useEffect } from 'react';
import { t } from "../../utils/translation-fallback";
import { MapPin, Clock, Phone } from 'lucide-react';
import { useCart } from '../../hooks/useCart';
import { UserContext } from '../../context/UserContext';
import { PickupPointsContext } from '../../context/PickupPointsContext';
import { formatPrice } from '../../utils/helpers';
import { useBackButton } from '../../hooks/useBackButton';
import CustomDropdown from '../common/CustomDropdown';
import { usersAPI, checkoutAccount, checkoutCustomer, checkoutItems } from '../../services/api';
import { useCartQuote, CALCULATING_LABEL } from '../../hooks/useCartQuote';
import { useToast } from '../../context/ToastContext';
import {
  YANDEX_PAID_SEPARATELY, BTS_PAID_ON_RECEIPT, DELIVERY_NOT_CHOSEN_LABEL, DELIVERY_POINT_NOT_CHOSEN_LABEL,
  deliveryFeeLabel, fixedDeliveryPaymentType
} from '../../utils/deliveryCharge';

export { CALCULATING_LABEL };

// Required fields, checked here on their own: the server quote only says the
// cart can be PRICED (valid); name, phone, Yandex district/address, BTS
// address are checked again by POST /api/orders create.
export function missingCheckoutFields({ fullName, phone, courier, yandexDistrict, yandexAddress, btsAddress, pickupPoint }) {
  const missing = [];
  if (!String(fullName || '').trim()) missing.push('Ism');
  if (String(phone || '').replace(/\D/g, '').slice(3).length !== 9) missing.push('Telefon raqami');
  if (!courier) missing.push('Yetkazib berish usuli');
  else if (courier === 'Yandex') {
    if (!yandexDistrict) missing.push('Tuman');
    if (!String(yandexAddress || '').trim()) missing.push('Manzil');
  } else if (courier === 'BTS') {
    if (!String(btsAddress || '').trim()) missing.push('Manzil');
  } else if (!fixedDeliveryPaymentType(courier) && !pickupPoint) {
    missing.push('Olib ketish punkti');
  }
  return missing;
}

// Self-pickup store address
const SELF_PICKUP_ADDRESS = {
  name: 'AILEM Do\'koni',
  address: 'Yunusobod-19, 44 dom, Toshkent',
  phone: '+998 99 221 11 12',
  workingHours: '09:00 - 18:00'
};

// Tashkent districts for Yandex delivery
const TASHKENT_DISTRICTS = [
  'Bektemir',
  'Chilonzor',
  'Mirobod',
  'Mirzo Ulug\'bek',
  'Sergeli',
  'Shayxontohur',
  'Uchtepa',
  'Yashnobod',
  'Yakkasaroy',
  'Yunusobod',
  'Olmazor'
];

// What is typed here belongs to one customer: a sign-in as somebody else (in
// another tab) starts an empty form
const CheckoutPage = ({ onNavigate }) => {
  const { user } = useContext(UserContext);
  return <CustomerCheckout key={checkoutCustomer(user)} onNavigate={onNavigate} />;
};

const CustomerCheckout = ({ onNavigate }) => {
  const { cartItems } = useCart();
  const { user } = useContext(UserContext);
  const toast = useToast();
  const {
    getCourierServices,
    getStatesByCourier,
    getCitiesByCourierAndState,
    getPickupPointsByCourierStateCity
  } = useContext(PickupPointsContext);

  // Format phone number helper
  const formatPhoneNumber = (value) => {
    // Remove all non-digit characters except +
    const cleaned = value.replace(/[^\d+]/g, '');

    // Ensure it starts with +998
    if (!cleaned.startsWith('+998')) {
      return '+998 ';
    }

    // Get digits after +998
    const digits = cleaned.slice(4);

    // Format: +998 90 111 11 11
    let formatted = '+998';
    if (digits.length > 0) {
      formatted += ' ' + digits.slice(0, 2);
    }
    if (digits.length > 2) {
      formatted += ' ' + digits.slice(2, 5);
    }
    if (digits.length > 5) {
      formatted += ' ' + digits.slice(5, 7);
    }
    if (digits.length > 7) {
      formatted += ' ' + digits.slice(7, 9);
    }

    return formatted;
  };

  const [formData, setFormData] = useState({
    fullName: user.name || '',
    phone: user.phone?.startsWith('+998') ? formatPhoneNumber(user.phone) : '+998 '
  });

  const [useBonusPoints, setUseBonusPoints] = useState(false);
  const [showMissing, setShowMissing] = useState(false);

  // Common state
  const [pickupCourier, setPickupCourier] = useState('');

  // Yandex specific state
  const [yandexDistrict, setYandexDistrict] = useState('');
  const [yandexAddress, setYandexAddress] = useState('');

  // Other couriers state
  const [pickupState, setPickupState] = useState('');
  const [pickupCity, setPickupCity] = useState('');
  const [selectedPickupPoint, setSelectedPickupPoint] = useState(null);

  // Available options for other couriers
  const [availableStates, setAvailableStates] = useState([]);
  const [availableCities, setAvailableCities] = useState([]);
  const [availablePickupPoints, setAvailablePickupPoints] = useState([]);

  // BTS specific state
  const [btsAddress, setBtsAddress] = useState('');

  // Get all courier services including Yandex, BTS, and self-pickup
  const allCouriers = ["O'zi olib ketish", 'Yandex', 'BTS', ...getCourierServices()];

  // Use native Telegram BackButton
  useBackButton(() => onNavigate('cart'));

  // Reset fields when courier changes
  useEffect(() => {
    setYandexDistrict('');
    setYandexAddress('');
    setBtsAddress('');
    setPickupState('');
    setPickupCity('');
    setSelectedPickupPoint(null);
    setAvailableStates([]);
    setAvailableCities([]);
    setAvailablePickupPoints([]);
  }, [pickupCourier]);

  // Update available states when non-Yandex/non-self-pickup courier is selected
  useEffect(() => {
    if (pickupCourier && pickupCourier !== 'Yandex' && pickupCourier !== "O'zi olib ketish" && pickupCourier !== 'BTS') {
      const states = getStatesByCourier(pickupCourier);
      console.log('🔍 Checkout Debug:', {
        pickupCourier,
        availableStates: states,
        statesCount: states.length
      });
      setAvailableStates(states);
      setPickupState('');
      setPickupCity('');
      setSelectedPickupPoint(null);
    }
  }, [pickupCourier, getStatesByCourier]);

  // Update available cities when state changes
  useEffect(() => {
    if (pickupCourier && pickupCourier !== 'Yandex' && pickupCourier !== "O'zi olib ketish" && pickupCourier !== 'BTS' && pickupState) {
      const cities = getCitiesByCourierAndState(pickupCourier, pickupState);
      setAvailableCities(cities);
      setPickupCity('');
      setSelectedPickupPoint(null);
    }
  }, [pickupCourier, pickupState, getCitiesByCourierAndState]);

  // Update available pickup points when city changes
  useEffect(() => {
    if (pickupCourier && pickupCourier !== 'Yandex' && pickupCourier !== "O'zi olib ketish" && pickupCourier !== 'BTS' && pickupState && pickupCity) {
      const points = getPickupPointsByCourierStateCity(pickupCourier, pickupState, pickupCity);
      setAvailablePickupPoints(points);
      setSelectedPickupPoint(null);
    }
  }, [pickupCourier, pickupState, pickupCity, getPickupPointsByCourierStateCity]);

  // All amounts come from the server (POST /api/cart/quote, read-only), priced
  // by the same rules as order creation. Only what changes the price is sent:
  // the lines, the courier / pickup point and the bonus choice — typing a
  // name or an address does not re-price.
  const account = checkoutAccount(user);
  const fixedPaymentType = fixedDeliveryPaymentType(pickupCourier);
  const needsPickupPoint = Boolean(pickupCourier) && !fixedPaymentType;
  const quoteDelivery = !pickupCourier ? null
    : needsPickupPoint
      ? (selectedPickupPoint ? { courier: pickupCourier, pickupPointId: selectedPickupPoint.id } : null)
      : { courier: pickupCourier };
  const quoteRequest = cartItems.length === 0 ? null : {
    account,
    ...(account === 'user' && { customerId: user.id }),
    items: checkoutItems(cartItems),
    ...(quoteDelivery ? { delivery: quoteDelivery } : {}),
    useBonusPoints: account === 'user' && useBonusPoints
  };
  const { pending, quote, lastQuote, error: quoteError, retry: retryQuote } = useCartQuote(quoteRequest, { scope: user?.id ?? null });

  const bonus = quote?.bonus || null;
  // The bonus block keeps its layout from the last answer while recalculating
  // (the checkbox must not vanish under the buyer's finger); its amounts show
  // «Hisoblanmoqda…» until the current answer arrives.
  const bonusLayout = bonus || lastQuote?.bonus || null;
  const delivery = quote?.delivery || null;
  const deliveryProblem = delivery?.code ? delivery : null;
  const lineProblems = (quote?.lines || []).filter(l => l.status !== 'ok');
  const isPostpaid = delivery?.shippingPaymentType === 'postpaid';

  let shippingSummary = deliveryFeeLabel(pickupCourier);
  if (!pickupCourier) shippingSummary = DELIVERY_NOT_CHOSEN_LABEL;
  else if (needsPickupPoint && !selectedPickupPoint) shippingSummary = DELIVERY_POINT_NOT_CHOSEN_LABEL;
  else if (!shippingSummary) {
    if (pending) shippingSummary = CALCULATING_LABEL;
    else if (deliveryProblem) shippingSummary = "Narx mavjud emas";
    else if (delivery) shippingSummary = delivery.fee === 0 ? t('cart.deliveryFree') : formatPrice(delivery.fee);
    else shippingSummary = '—';
  }

  const missing = missingCheckoutFields({
    fullName: formData.fullName, phone: formData.phone, courier: pickupCourier,
    yandexDistrict, yandexAddress, btsAddress, pickupPoint: selectedPickupPoint
  });
  // Continue only with the answer to the latest request, for a priceable order
  const quoteBlocks = pending || Boolean(quoteError) || lineProblems.length > 0 || Boolean(deliveryProblem);
  const canContinue = !pending && quote?.valid === true && Number.isFinite(quote.total);

  const handleInputChange = (e) => {
    const { name, value } = e.target;

    // Special handling for phone field
    if (name === 'phone') {
      // Format the phone number
      const formatted = formatPhoneNumber(value);

      // Limit to 9 digits after +998 (total formatted: +998 90 111 11 11 = 17 chars with spaces)
      const digitsOnly = formatted.replace(/[^\d]/g, '').slice(3); // Get digits after 998
      if (digitsOnly.length > 9) {
        return; // Don't allow more than 9 digits
      }

      setFormData(prev => ({
        ...prev,
        [name]: formatted
      }));
      return;
    }

    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (missing.length > 0) {
      setShowMissing(true);
      toast.warning(`To'ldiring: ${missing.join(', ')}`);
      return;
    }
    // never continue with an old amount or a cart that cannot be priced
    if (!canContinue) return;

    // Save phone number to user profile if not already saved
    if (user.id && !user.isGuest) {
      const cleanPhone = formData.phone.replace(/\s/g, ''); // Remove spaces
      if (!user.phone || user.phone !== cleanPhone) {
        try {
          await usersAPI.updateSelf({ phone: cleanPhone }, { customerId: user.id });
          console.log('✅ Phone number saved to user profile');
        } catch (error) {
          console.error('❌ Failed to save phone number:', error);
          // Don't block checkout if this fails
        }
      }
    }

    // Prepare delivery info based on courier type
    let deliveryInfo;
    if (pickupCourier === "O'zi olib ketish") {
      deliveryInfo = {
        courier: pickupCourier,
        address: SELF_PICKUP_ADDRESS.address,
        city: 'Toshkent',
        state: 'Toshkent',
        type: 'self_pickup',
        fullName: formData.fullName,
        phone: formData.phone
      };
    } else if (pickupCourier === 'Yandex') {
      deliveryInfo = {
        courier: pickupCourier,
        district: yandexDistrict,
        address: yandexAddress,
        city: 'Tashkent',
        state: 'Tashkent Region',
        type: 'home_delivery',
        fullName: formData.fullName,
        phone: formData.phone
      };
    } else if (pickupCourier === 'BTS') {
      deliveryInfo = {
        courier: pickupCourier,
        address: btsAddress,
        type: 'bts_delivery',
        fullName: formData.fullName,
        phone: formData.phone
      };
    } else {
      deliveryInfo = {
        courier: pickupCourier,
        pickupPoint: selectedPickupPoint,
        address: selectedPickupPoint?.address || '',
        city: selectedPickupPoint?.city || pickupCity || '',
        state: selectedPickupPoint?.state || pickupState || 'N/A',
        type: 'pickup',
        fullName: formData.fullName,
        phone: formData.phone
      };
    }

    // Pass checkout data to payment page
    onNavigate('payment', {
      checkoutData: {
        ...formData,
        ...deliveryInfo,
        useBonusPoints: account === 'user' && useBonusPoints,
        bonusPointsUsed: quote.bonus.used,
        bonusDiscount: quote.bonus.discount,
        subtotal: quote.subtotal,
        deliveryFee: quote.delivery.fee,
        total: quote.total,
        customerId: checkoutCustomer(user), // PaymentPage uses this only for the same customer
        // A new checkout starts a new attempt; a reload on /payment reuses it.
        attemptKey: crypto.randomUUID(),
        // the amount the buyer saw here; PaymentPage asks again if it changes
        quotedTotal: quote.total,
        shippingPaymentType: quote.delivery.shippingPaymentType
      }
    });
  };

  return (
    <div className="pb-20 lg:pb-8">
      <form onSubmit={handleSubmit} className="p-4 space-y-6">
        <h2 className="text-2xl font-bold">{t('checkout.title')}</h2>

        <div className="lg:flex lg:gap-8 lg:items-start">
        <div className="space-y-6 lg:flex-1">

        {/* Personal Information */}
        <div className="bg-white rounded-lg shadow-md p-4">
          <h3 className="text-lg font-semibold mb-4">{t('checkout.deliveryInfo')}</h3>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                {t('checkout.fullName')} *
              </label>
              <input
                type="text"
                name="fullName"
                value={formData.fullName}
                onChange={handleInputChange}
                required
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                {t('checkout.phone')} *
              </label>
              <input
                type="tel"
                name="phone"
                value={formData.phone}
                onChange={handleInputChange}
                onKeyDown={(e) => {
                  // Prevent backspace/delete if cursor is at position 4 or before (before the space after +998)
                  const cursorPos = e.target.selectionStart;
                  if ((e.key === 'Backspace' || e.key === 'Delete') && cursorPos <= 5) {
                    e.preventDefault();
                  }
                  // Prevent arrow left if at position 5
                  if (e.key === 'ArrowLeft' && cursorPos <= 5) {
                    e.preventDefault();
                  }
                }}
                onClick={(e) => {
                  // If user clicks before +998, move cursor after it
                  if (e.target.selectionStart < 5) {
                    e.target.setSelectionRange(5, 5);
                  }
                }}
                placeholder="+998 90 111 11 11"
                maxLength={17}
                required
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
          </div>
        </div>

        {/* Delivery Selection */}
        <div className="bg-white rounded-lg shadow-md p-4">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <MapPin className="w-5 h-5" />
            {t('checkout.deliveryMethod')} *
          </h3>

          <div className="space-y-4">
            {/* Courier Service Dropdown */}
            <div>
              <CustomDropdown
                value={pickupCourier}
                onChange={(value) => setPickupCourier(value)}
                options={allCouriers}
                placeholder={`-- ${t('checkout.chooseCourier')} --`}
                required
              />
            </div>

            {/* Self-Pickup: Show store address */}
            {pickupCourier === "O'zi olib ketish" && (
              <div className="bg-green-50 border-2 border-green-200 rounded-lg p-4">
                <div className="flex items-start gap-3">
                  <MapPin className="w-5 h-5 text-green-600 mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="font-semibold text-gray-900">{SELF_PICKUP_ADDRESS.name}</p>
                    <p className="text-sm text-gray-600 mt-2">{SELF_PICKUP_ADDRESS.address}</p>
                    <p className="text-sm text-gray-600 mt-2">Ish vaqti: {SELF_PICKUP_ADDRESS.workingHours}</p>
                    <a href={`tel:${SELF_PICKUP_ADDRESS.phone.replace(/\s/g, '')}`} className="flex items-center gap-1 text-sm text-gray-600 mt-2">
                      <Phone className="w-4 h-4 flex-shrink-0" />
                      {SELF_PICKUP_ADDRESS.phone}
                    </a>
                  </div>
                </div>
              </div>
            )}

            {/* Yandex: District + Manual Address */}
            {pickupCourier === 'Yandex' && (
              <>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    2. {t('checkout.selectDistrict')}
                  </label>
                  <CustomDropdown
                    value={yandexDistrict}
                    onChange={(value) => setYandexDistrict(value)}
                    options={TASHKENT_DISTRICTS}
                    placeholder={`-- ${t('checkout.chooseDistrict')} --`}
                    required
                  />
                </div>

                {yandexDistrict && (
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      3. {t('checkout.enterAddress')}
                    </label>
                    <textarea
                      value={yandexAddress}
                      onChange={(e) => setYandexAddress(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent"
                      rows="3"
                      placeholder={t('checkout.addressPlaceholder')}
                      required
                    />
                    <p className="text-xs text-gray-500 mt-1">
                      {t('checkout.deliverTo', { district: yandexDistrict })}
                    </p>
                  </div>
                )}
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm" data-yandex-note>
                  <p className="text-blue-800 font-medium">{YANDEX_PAID_SEPARATELY}</p>
                </div>
              </>
            )}

            {/* BTS: Manual Address + Postpaid delivery */}
            {pickupCourier === 'BTS' && (
              <>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    2. Yetkazish manzilini kiriting
                  </label>
                  <textarea
                    value={btsAddress}
                    onChange={(e) => setBtsAddress(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent"
                    rows="3"
                    placeholder="Viloyat, shahar, ko'cha, uy raqami..."
                    required
                  />
                </div>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm">
                  <p className="text-blue-800 font-medium" data-bts-note>
                    {BTS_PAID_ON_RECEIPT}
                  </p>
                </div>
              </>
            )}

            {/* Other Couriers: State → City → Pickup Point */}
            {pickupCourier && pickupCourier !== 'Yandex' && pickupCourier !== "O'zi olib ketish" && pickupCourier !== 'BTS' && (
              <>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    2. {t('checkout.selectState')}
                  </label>
                  <CustomDropdown
                    value={pickupState}
                    onChange={(value) => setPickupState(value)}
                    options={availableStates}
                    placeholder={`-- ${t('checkout.chooseState')} --`}
                    required
                  />
                </div>

                {pickupState && (
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      3. {t('checkout.city')}
                    </label>
                    <CustomDropdown
                      value={pickupCity}
                      onChange={(value) => setPickupCity(value)}
                      options={availableCities}
                      placeholder={`-- ${t('checkout.selectCity')} --`}
                      required
                    />
                  </div>
                )}

                {pickupState && pickupCity && availablePickupPoints.length > 0 && (
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      4. {t('checkout.selectPickupLocation')}
                    </label>
                    <div className="space-y-2">
                      {availablePickupPoints.map((point) => (
                        <label
                          key={point.id}
                          className={`flex flex-col p-3 border-2 rounded-lg cursor-pointer transition-all ${
                            selectedPickupPoint?.id === point.id
                              ? 'border-accent bg-accent/5'
                              : 'border-gray-300 hover:border-gray-400'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <input
                              type="radio"
                              name="pickupPoint"
                              value={point.id}
                              checked={selectedPickupPoint?.id === point.id}
                              onChange={() => setSelectedPickupPoint(point)}
                              className="w-4 h-4 text-accent mt-1"
                            />
                            <div className="flex-1">
                              <p className="font-semibold text-gray-800">{point.address}</p>
                              <div className="flex items-center gap-4 mt-2 text-sm text-gray-600">
                                <span className="flex items-center gap-1">
                                  <Clock className="w-4 h-4" />
                                  {point.workingHours}
                                </span>
                                <span className="flex items-center gap-1">
                                  <Phone className="w-4 h-4" />
                                  {point.phone}
                                </span>
                              </div>
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {pickupState && pickupCity && availablePickupPoints.length === 0 && (
                  <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg text-center">
                    <p className="text-sm text-yellow-800">{t('checkout.noPickupPoints')}</p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Bonus Points — signed-in customers only; figures from the server */}
        {account === 'user' && (
          <div className="bg-white rounded-lg shadow-md p-4">
            <h3 className="text-lg font-semibold mb-4">{t('cart.bonusPoints')}</h3>

            {bonus ? (
              <div className="mb-3">
                <p className="text-sm text-gray-600">
                  {t('cart.availableBonus', { points: bonus.balance })}
                </p>
                <p className="text-sm text-gray-600">
                  {t('cart.maxBonus', { points: bonus.available })}
                  {' = '}{formatPrice(bonus.available * bonus.pointValue)}
                </p>
              </div>
            ) : (
              <p className="mb-3 text-sm text-gray-500" data-bonus-pending>{pending ? CALCULATING_LABEL : '—'}</p>
            )}

            {(useBonusPoints || bonusLayout?.available > 0) && (
              <label className="flex items-center gap-3 p-3 border-2 border-gray-300 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={useBonusPoints}
                  onChange={(e) => setUseBonusPoints(e.target.checked)}
                  className="w-5 h-5 text-accent"
                />
                <span>{t('cart.applyBonus')} ({bonus ? formatPrice(bonus.available * bonus.pointValue) : CALCULATING_LABEL})</span>
              </label>
            )}
          </div>
        )}

        </div>{/* end left column */}

        <div className="space-y-6 mt-6 lg:mt-0 lg:w-96 lg:sticky lg:top-20 lg:flex-shrink-0">

        {/* Order Summary */}
        <div className="bg-white rounded-lg shadow-md p-4">
          <h3 className="text-lg font-semibold mb-4">{t('checkout.orderSummary')}</h3>

          <div className="space-y-2" aria-busy={pending}>
            <div className="flex justify-between text-gray-700">
              <span>{t('cart.subtotal')}</span>
              <span data-testid="checkout-subtotal">{pending ? CALCULATING_LABEL : quote ? formatPrice(quote.subtotal) : '—'}</span>
            </div>

            {!pending && bonus?.discount > 0 && (
              <div className="flex justify-between text-success">
                <span>{t('checkout.bonusDiscount')}</span>
                <span>-{formatPrice(bonus.discount)}</span>
              </div>
            )}

            <div className="flex justify-between">
              <span className="text-gray-700">{t('cart.delivery')}</span>
              <span className="font-semibold">{shippingSummary}</span>
            </div>

            {!pending && lineProblems.length > 0 && (
              <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700" data-line-problems>
                <ul className="space-y-1">
                  {lineProblems.map(l => (
                    <li key={l.index}>«{cartItems[l.index]?.name || 'Mahsulot'}»: {l.message}</li>
                  ))}
                </ul>
                <button type="button" onClick={() => onNavigate('cart')} className="block mt-2 font-semibold underline">
                  Savatga qaytish
                </button>
              </div>
            )}

            {!pending && deliveryProblem && (
              <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {deliveryProblem.message}
              </div>
            )}

            {!pending && quoteError && (
              <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                Summani hisoblab bo'lmadi: {quoteError.message}
                {['SESSION_REQUIRED', 'CUSTOMER_CHANGED'].includes(quoteError.code) ? (
                  <button type="button" onClick={() => onNavigate('login')} className="block mt-2 font-semibold underline">
                    Telegram orqali kirish
                  </button>
                ) : (
                  <button type="button" onClick={retryQuote} className="block mt-2 font-semibold underline">
                    Qayta urinish
                  </button>
                )}
              </div>
            )}

            {/* Show notice if shipping is postpaid */}
            {!pending && delivery?.fee > 0 && isPostpaid && (
              <div className="bg-orange-50 border border-orange-200 rounded-lg p-3 text-sm">
                <p className="text-orange-800 font-medium">
                  ⚠️ Yetkazib berish to'lovi pickup punktida to'lanadi
                </p>
                <p className="text-orange-600 text-xs mt-1">
                  Yetkazib berish to'lovi ({formatPrice(delivery.fee)}) onlayn to'lovga kiritilmagan. Mahsulotni olishda to'lanadi.
                </p>
              </div>
            )}

            <div className="border-t border-gray-300 pt-2 mt-2">
              <div className="flex justify-between text-xl font-bold">
                <span>{t('cart.total')}</span>
                <span className="text-primary" data-testid="checkout-total">
                  {pending ? CALCULATING_LABEL : (quote && Number.isFinite(quote.total)) ? formatPrice(quote.total) : '—'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Continue Button */}
        <button
          type="submit"
          disabled={quoteBlocks}
          className="w-full bg-accent text-white py-4 rounded-lg font-semibold hover:bg-red-700 transition-colors disabled:opacity-50"
        >
          {pending ? CALCULATING_LABEL : t('checkout.placeOrder')}
        </button>
        {showMissing && missing.length > 0 && (
          <p role="alert" className="text-sm text-red-700" data-missing-fields>
            To'ldiring: {missing.join(', ')}
          </p>
        )}

        </div>{/* end right column */}
        </div>{/* end flex wrapper */}
      </form>
    </div>
  );
};

export default CheckoutPage;
