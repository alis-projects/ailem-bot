// Browser side of the order status token (see src/lib/orderStatusToken.js).
//
// The token travels only in the URL FRAGMENT (#t=…) of the Payme return link:
// browsers never send a fragment to the server (not in request lines, proxy
// or app logs, not in Referer), and it is removed from the address bar on
// arrival. In this tab it is kept in sessionStorage; in the same browser the
// pendingPayment record (localStorage) also carries it, in case the payment
// page drops the fragment.
import { loadFromLocalStorage } from './helpers';

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const key = (orderId) => `orderStatusToken:${orderId}`;

export function tokenFromHash(hash) {
  const m = /(?:^#|&)t=([^&]+)/.exec(String(hash || ''));
  const t = m ? decodeURIComponent(m[1]) : null;
  return t && TOKEN_RE.test(t) ? t : null;
}

// → { token, fromHash }
export function readStatusToken(orderId) {
  if (typeof window === 'undefined' || !orderId) return { token: null, fromHash: false };
  const fromHash = tokenFromHash(window.location.hash);
  if (fromHash) return { token: fromHash, fromHash: true };
  try {
    const kept = sessionStorage.getItem(key(orderId));
    if (kept && TOKEN_RE.test(kept)) return { token: kept, fromHash: false };
  } catch { /* storage blocked */ }
  const pending = loadFromLocalStorage('pendingPayment', null);
  if (pending && String(pending.orderId) === String(orderId) && TOKEN_RE.test(String(pending.statusToken || ''))) {
    return { token: pending.statusToken, fromHash: false };
  }
  return { token: null, fromHash: false };
}

export function rememberStatusToken(orderId, token) {
  if (!orderId || !token) return;
  try { sessionStorage.setItem(key(orderId), token); } catch { /* storage blocked */ }
}

// remove #… from the address bar without a navigation or a server request
export function stripHashFromAddress() {
  if (typeof window === 'undefined' || !window.location.hash) return;
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
}

export const statusReturnUrl = (appUrl, orderNumber, token) =>
  `${appUrl}/payment/status?order=${encodeURIComponent(orderNumber)}&method=payme${token ? `#t=${encodeURIComponent(token)}` : ''}`;
