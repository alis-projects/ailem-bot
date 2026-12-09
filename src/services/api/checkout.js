// ============================================
// CHECKOUT (server-priced customer orders)
// ============================================

// Customer orders are priced and stored by app/api/orders (service role).
// The browser sends ids, quantities and the delivery choice only.
export class CheckoutError extends Error {
  constructor(code, message, status, quote, details) {
    super(message || code);
    this.name = 'CheckoutError';
    this.code = code;
    this.status = status;
    this.quote = quote || null;
    this.details = details || null;
  }
}

async function postCheckout(path, payload, { signal, attemptKey } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(attemptKey && { 'Idempotency-Key': attemptKey })
      },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {})
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw new CheckoutError('ABORTED', 'aborted', 0);
    throw new CheckoutError('NETWORK', "Tarmoq xatosi. Qayta urinib ko'ring", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CheckoutError(data.error || 'SERVER_ERROR', data.message, res.status, data.quote, data.details);
  return data;
}

export const checkoutAPI = {
  // READ-ONLY amounts for the checkout screen (app/api/cart/quote): per-line
  // status, goods subtotal, delivery, bonus, and `total` only for a priceable
  // order. request: { account, items, delivery?: { courier, pickupPointId? }, useBonusPoints }
  async cartQuote(request, { signal } = {}) {
    const { quote } = await postCheckout('/api/cart/quote', request, { signal });
    return quote;
  },
  // request: { account, items: [{productId, color, size, quantity}], delivery, useBonusPoints }
  async quote(request, { signal } = {}) {
    const { quote } = await postCheckout('/api/orders', { ...request, mode: 'quote' }, { signal });
    return quote;
  },
  // Stores the order only if expectedTotal equals the server total;
  // otherwise throws CheckoutError('TOTAL_MISMATCH') carrying the new quote.
  async create(request, expectedTotal, { attemptKey } = {}) {
    const { order } = await postCheckout('/api/orders', { ...request, mode: 'create', expectedTotal }, { attemptKey });
    return order;
  }
};

// Build the checkout request from cart items and checkout form data
// account: 'user' for a signed-in customer — the server takes the identity
// from the httpOnly session cookie, never from an id in this request.
export const checkoutAccount = (user) => (user && !user.isGuest && user.telegramId ? 'user' : 'guest');
export const checkoutItems = (cartItems) => (cartItems || []).map(item => ({
  productId: item.id,
  // permanent variant id when the cart line has one; old saved carts send
  // only colour/size and the server resolves them by name
  ...(item.variantId ? { variantId: item.variantId } : {}),
  color: item.selectedColor || null,
  size: item.selectedSize || null,
  quantity: item.quantity
}));

export function buildCheckoutRequest(user, cartItems, checkoutData) {
  return {
    account: checkoutAccount(user),
    items: checkoutItems(cartItems),
    delivery: {
      courier: checkoutData?.courier,
      pickupPointId: checkoutData?.pickupPoint?.id ?? null,
      district: checkoutData?.district || null,
      address: checkoutData?.address || null,
      fullName: checkoutData?.fullName,
      phone: checkoutData?.phone
    },
    useBonusPoints: !!checkoutData?.useBonusPoints
  };
}
