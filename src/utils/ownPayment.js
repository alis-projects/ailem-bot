// The payments started in this browser. Only the customer who started one may
// have the paid lines taken out of the cart: by the return from Payme somebody
// else can be signed in here. pendingPayment (localStorage) carries the payment
// until that customer is back; then it stays in this tab.
import { loadFromLocalStorage } from './helpers';

const key = (orderId) => `ownPayment:${orderId}`;
// customerId: null for a guest, undefined for a payment started before it was kept
const paymentOf = (pending) => ({
  customerId: pending?.customerId,
  items: Array.isArray(pending?.items) ? pending.items : null
});

export function rememberOwnPayment(pending) {
  try { sessionStorage.setItem(key(pending.orderId), JSON.stringify(paymentOf(pending))); } catch { /* storage blocked */ }
}

// → null (not started here) or { customerId, items }: the lines of the order
// request; a payment started before this release has neither
export function readOwnPayment(orderId) {
  if (typeof window === 'undefined' || !orderId) return null;
  const pending = loadFromLocalStorage('pendingPayment', null);
  if (pending && String(pending.orderId) === String(orderId)) return paymentOf(pending);
  try {
    const kept = JSON.parse(sessionStorage.getItem(key(orderId)));
    return kept ? paymentOf(kept) : null;
  } catch {
    return null;
  }
}

// Started by somebody other than the customer shown now (null for a guest)
export const isSomebodyElses = (payment, customerId) =>
  payment.customerId !== undefined && payment.customerId !== customerId;

// Certainly started by the customer shown now. An older record does not say
// whose it is; then only the server can: it names the buyer to the buyer alone.
export function isPaidBy(payment, customerId, order) {
  if (payment.customerId !== undefined) return payment.customerId === customerId;
  return Boolean(customerId) && order.access === 'owner' && String(order.userId) === String(customerId);
}
