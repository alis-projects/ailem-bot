import { createHash, createHmac } from 'node:crypto';
import { hashStatusToken } from './orderStatusToken';

export const CHECKOUT_ATTEMPT_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Use only fields the checkout understands, in a fixed order. Keep line order
// because the response and per-line errors use the same order as the cart.
export function checkoutAttempt(key, userId, body) {
  const attemptKey = key.toLowerCase();
  const lines = Array.isArray(body.items) ? body.items.map(line => [
    line?.productId, line?.variantId, line?.color, line?.size, line?.quantity,
  ]) : null;
  const delivery = body.delivery;
  const inputs = [
    body.account, userId ?? null, lines,
    delivery?.courier, delivery?.pickupPointId ?? null, delivery?.district,
    delivery?.address, delivery?.fullName, delivery?.phone,
    body.account === 'user' && body.useBonusPoints === true,
    Math.round(Number(body.expectedTotal) * 100),
  ];
  return {
    key: attemptKey,
    keyHash: createHash('sha256').update(attemptKey).digest('hex'),
    requestHash: createHmac('sha256', attemptKey).update(JSON.stringify(inputs)).digest('hex'),
  };
}

// Derive the same high-entropy status proof on replay. Store only its hash;
// after a server secret rotation the original issued link still works.
export function attemptedOrderStatusToken(secret, attempt, orderId) {
  const token = createHmac('sha256', secret)
    .update(JSON.stringify(['ailem:checkout-status:v1', attempt.key, orderId]))
    .digest('base64url');
  return { token, hash: hashStatusToken(token) };
}
