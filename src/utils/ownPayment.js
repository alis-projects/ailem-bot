// The payments this tab's browser started. Only that browser may take the paid
// lines out of its cart. pendingPayment (localStorage) carries them until the
// customer is back; then they stay in this tab.
import { loadFromLocalStorage } from './helpers';

const key = (orderId) => `ownPayment:${orderId}`;
const itemsOf = (pending) => (Array.isArray(pending?.items) ? pending.items : null);

export function rememberOwnPayment(pending) {
  try { sessionStorage.setItem(key(pending.orderId), JSON.stringify({ items: itemsOf(pending) })); } catch { /* storage blocked */ }
}

// → null (not started here) or { items }: the lines of the order request, null
// for a payment started before they were kept
export function readOwnPayment(orderId) {
  if (typeof window === 'undefined' || !orderId) return null;
  const pending = loadFromLocalStorage('pendingPayment', null);
  if (pending && String(pending.orderId) === String(orderId)) return { items: itemsOf(pending) };
  try {
    const kept = JSON.parse(sessionStorage.getItem(key(orderId)));
    return kept ? { items: itemsOf(kept) } : null;
  } catch {
    return null;
  }
}
