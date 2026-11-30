// Yandex delivery is not part of the order amount: the buyer pays Yandex
// separately, at the actual price of the trip. The order stores delivery_fee
// 0 and shipping_payment_type 'postpaid'; no screen may call it free.

export const YANDEX_COURIER = 'Yandex';

// short value for the «Yetkazib berish» line of a summary
export const YANDEX_FEE_LABEL = "Alohida to'lanadi";
// what the buyer must understand
export const YANDEX_PAID_SEPARATELY =
  "Yandex yetkazib berish buyurtma summasiga kiritilmagan — haqiqiy narx bo'yicha alohida to'lanadi";

const courierOf = (o) => {
  if (!o) return '';
  if (typeof o === 'string') return o;
  const c = o.courier;
  if (typeof c === 'string') return c;
  return c?.name || o.deliveryInfo?.courier || o.delivery_info?.courier || o.checkoutCourier || '';
};

// an order, checkout data or a courier name
export function isYandexDelivery(o) {
  if (!o) return false;
  if (typeof o !== 'string') {
    const type = o.deliveryInfo?.type || o.delivery_info?.type;
    if (type === 'home_delivery') return true;
  }
  return /^\s*yandex\b/i.test(courierOf(o));
}

// BTS: the delivery is paid to BTS when the parcel is received; not part of
// the order amount either (delivery_fee 0).
export const BTS_FEE_LABEL = "Qabul qilishda to'lanadi";
export const BTS_PAID_ON_RECEIPT =
  "BTS yetkazib berish buyurtma summasiga kiritilmagan — mahsulotni qabul qilishda to'lanadi";

export function isBtsDelivery(o) {
  if (!o) return false;
  if (typeof o !== 'string') {
    const type = o.deliveryInfo?.type || o.delivery_info?.type;
    if (type === 'bts_delivery') return true;
  }
  return /^\s*bts\b/i.test(courierOf(o));
}

// before a delivery method is chosen the summary shows no amount and no «Bepul»
export const DELIVERY_NOT_CHOSEN_LABEL = 'Usul tanlanmagan';
// a pickup-point courier is chosen but not the region / point yet: no price yet
export const DELIVERY_POINT_NOT_CHOSEN_LABEL = 'Punktni tanlang';

// value of the «Yetkazib berish» line, or null to show the fee as a price
export function deliveryFeeLabel(courierOrOrder) {
  if (isYandexDelivery(courierOrOrder)) return YANDEX_FEE_LABEL;
  if (isBtsDelivery(courierOrOrder)) return BTS_FEE_LABEL;
  return null;
}
export function deliveryFeeNote(courierOrOrder) {
  if (isYandexDelivery(courierOrOrder)) return YANDEX_PAID_SEPARATELY;
  if (isBtsDelivery(courierOrOrder)) return BTS_PAID_ON_RECEIPT;
  return null;
}

// BTS estimate at checkout (src/lib/btsClient.js via /api/delivery/bts)
export const BTS_ESTIMATE_LABEL = 'Taxminiy narx';
export const BTS_ESTIMATE_NOTE = "Bu taxminiy narx: buyurtma summasiga kiritilmagan, BTS'ga qabul qilishda to'lanadi";
export const BTS_UNAVAILABLE_MESSAGE = "BTS narxini hozir hisoblab bo'lmadi. Yetkazib berish narxi qabul qilishda to'lanadi";
