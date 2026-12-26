// Browser side of the order status token (see src/lib/orderStatusToken.js).
//
// The token travels only in the URL FRAGMENT (#t=…) of the Payme return link:
// browsers never send a fragment to the server (not in request lines, proxy
// or app logs, not in Referer), and it is removed from the address bar on
// arrival. In this tab it is kept in sessionStorage; in the same browser the
// pendingPayment record (localStorage) also carries it, in case the payment
// page drops the fragment. A kept token serves only the customer it was kept
// for: somebody else can sign in here. One that does not say whose it is (kept
// before that was written down) is not used; the return link still works.
import { loadFromLocalStorage } from './helpers';

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const key = (orderId) => `orderStatusToken:${orderId}`;

export function tokenFromHash(hash) {
  const m = /(?:^#|&)t=([^&]+)/.exec(String(hash || ''));
  const t = m ? decodeURIComponent(m[1]) : null;
  return t && TOKEN_RE.test(t) ? t : null;
}

const kept = (record, token) => (record?.customerId !== undefined && TOKEN_RE.test(String(token || '')) ? { token, customerId: record.customerId, fromHash: false } : null);

// → { token, customerId, fromHash }; customerId: whom the token serves (null: a
// guest). undefined for the link: it serves whoever opens it.
export function readStatusToken(orderId) {
  const none = { token: null, customerId: undefined, fromHash: false };
  if (typeof window === 'undefined' || !orderId) return none;
  const fromHash = tokenFromHash(window.location.hash);
  if (fromHash) return { token: fromHash, customerId: undefined, fromHash: true };
  try {
    const inTab = JSON.parse(sessionStorage.getItem(key(orderId)));
    const found = kept(inTab, inTab?.token);
    if (found) return found;
  } catch { /* storage blocked, or a token kept before its customer was */ }
  const pending = loadFromLocalStorage('pendingPayment', null);
  return (String(pending?.orderId) === String(orderId) && kept(pending, pending.statusToken)) || none;
}

export function rememberStatusToken(orderId, token, customerId) {
  if (!orderId || !token || customerId === undefined) return;
  try { sessionStorage.setItem(key(orderId), JSON.stringify({ token, customerId })); } catch { /* storage blocked */ }
}

// remove #… from the address bar without a navigation or a server request
export function stripHashFromAddress() {
  if (typeof window === 'undefined' || !window.location.hash) return;
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
}

export const statusReturnUrl = (appUrl, orderNumber, token) =>
  `${appUrl}/payment/status?order=${encodeURIComponent(orderNumber)}&method=payme${token ? `#t=${encodeURIComponent(token)}` : ''}`;
