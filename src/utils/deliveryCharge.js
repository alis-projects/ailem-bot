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
