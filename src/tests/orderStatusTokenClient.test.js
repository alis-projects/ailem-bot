// Browser side of the order status token: only in the URL fragment, read from
// the fragment / this tab / pendingPayment of the same order, never put into
// a query string.
import { afterEach, describe, expect, test } from 'vitest';
import { tokenFromHash, readStatusToken, rememberStatusToken, stripHashFromAddress, statusReturnUrl } from '../utils/orderStatusToken';
import { generatePaymeLink } from '../services/payme';

const TOKEN = 'vEa4Cx-QplpP3PEvicph-Ne6jyc7lG0LNbqrnYLxEuc';

afterEach(() => { sessionStorage.clear(); localStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('return link', () => {
  test('token only after #, never in the query', () => {
    const url = statusReturnUrl('https://www.ailem.uz', 'ORD-1-2', TOKEN);
    expect(url).toBe(`https://www.ailem.uz/payment/status?order=ORD-1-2&method=payme#t=${TOKEN}`);
    expect(new URL(url).search).not.toContain(TOKEN);
    expect(statusReturnUrl('https://www.ailem.uz', 'ORD-1-2', null)).toBe('https://www.ailem.uz/payment/status?order=ORD-1-2&method=payme');
  });
  test('the fragment survives inside the Payme link parameter', () => {
    const link = generatePaymeLink({ orderId: '1', amount: 1000, account: { order_id: '1' }, returnUrl: statusReturnUrl('https://www.ailem.uz', 'ORD-1-2', TOKEN) });
    const params = atob(decodeURIComponent(link.split('/').pop()));
    const c = params.split(';').find(p => p.startsWith('c='));
    expect(decodeURIComponent(c.slice(2))).toBe(`https://www.ailem.uz/payment/status?order=ORD-1-2&method=payme#t=${TOKEN}`);
  });
});

describe('readStatusToken', () => {
  test('from the fragment first', () => {
    window.history.replaceState(null, '', `/payment/status?order=ORD-1&method=payme#t=${TOKEN}`);
    expect(readStatusToken('ORD-1')).toEqual({ token: TOKEN, customerId: undefined, fromHash: true });
    expect(tokenFromHash('#t=short')).toBe(null);
    expect(tokenFromHash('#x=1&t=' + TOKEN)).toBe(TOKEN);
  });
  test('then this tab, then pendingPayment of the SAME order only', () => {
    window.history.replaceState(null, '', '/payment/status?order=ORD-1&method=payme');
    expect(readStatusToken('ORD-1').token).toBe(null);
    localStorage.setItem('pendingPayment', JSON.stringify({ orderId: 'ORD-2', statusToken: TOKEN, customerId: null }));
    expect(readStatusToken('ORD-1').token).toBe(null);
    localStorage.setItem('pendingPayment', JSON.stringify({ orderId: 'ORD-1', statusToken: TOKEN, customerId: null }));
    expect(readStatusToken('ORD-1')).toEqual({ token: TOKEN, customerId: null, fromHash: false });
    localStorage.clear();
    rememberStatusToken('ORD-1', TOKEN, 'anna');
    expect(readStatusToken('ORD-1')).toEqual({ token: TOKEN, customerId: 'anna', fromHash: false });
  });
  test('a kept token that does not say whose it is, is not used', () => {
    window.history.replaceState(null, '', '/payment/status?order=ORD-1&method=payme');
    localStorage.setItem('pendingPayment', JSON.stringify({ orderId: 'ORD-1', statusToken: TOKEN }));
    sessionStorage.setItem('orderStatusToken:ORD-1', TOKEN);
    expect(readStatusToken('ORD-1').token).toBe(null);
  });
  test('the fragment is removed from the address bar', () => {
    window.history.replaceState(null, '', `/payment/status?order=ORD-1&method=payme#t=${TOKEN}`);
    stripHashFromAddress();
    expect(window.location.href).not.toContain(TOKEN);
    expect(window.location.search).toBe('?order=ORD-1&method=payme');
  });
});
