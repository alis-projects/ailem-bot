'use client';

import { useEffect, useRef, useContext } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { UserContext } from '../context/UserContext';
import { loadFromLocalStorage, removeFromLocalStorage, saveToLocalStorage } from '../utils/helpers';
import { useCart } from '../hooks/useCart';
import { useToast } from '../context/ToastContext';
import { rememberStatusToken } from '../utils/orderStatusToken';
import { isPaidBy, isSomebodyElses, rememberOwnPayment } from '../utils/ownPayment';
import { checkoutCustomer, ordersAPI } from '../services/api';

const REFERRAL_TTL = 30 * 24 * 60 * 60 * 1000;
const PENDING_REFERRAL = 'pendingReferral';
const PAID_STATUSES = new Set(['approved', 'shipped', 'delivered']);

// Global side effects extracted from App.jsx
// Runs once at app startup — handles referrals, pending payments, image protection
export default function GlobalEffects() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading, setReferredBy } = useContext(UserContext);
  const referralInFlight = useRef(null);
  const toast = useToast();

  // Handle referral codes from URL (?ref=CODE)
  useEffect(() => {
    const rawCode = searchParams.get('ref');
    const code = rawCode?.trim();
    if (rawCode !== null) {
      if (code && code.length <= 64) {
        saveToLocalStorage(PENDING_REFERRAL, { code, expires: Date.now() + REFERRAL_TTL });
      }
      const url = new URL(window.location.href);
      url.searchParams.delete('ref');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }

    const pending = loadFromLocalStorage(PENDING_REFERRAL);
    if (!pending) return;
    if (pending.expires <= Date.now() || user?.referredBy) {
      removeFromLocalStorage(PENDING_REFERRAL);
      return;
    }
    if (loading || !user || user.isGuest || !setReferredBy || referralInFlight.current) return;

    referralInFlight.current = pending;
    setReferredBy(pending.code).then(attached => {
      const saved = loadFromLocalStorage(PENDING_REFERRAL);
      if (saved?.code === pending.code && saved.expires === pending.expires) {
        removeFromLocalStorage(PENDING_REFERRAL);
      }
      if (attached) toast.success("Xush kelibsiz! Siz do'stingiz orqali taklif qilindingiz!");
    }).catch(error => {
      // Keep the invitation so a later navigation or sign-in can retry.
      console.error('Referral attachment failed:', error);
    }).finally(() => {
      referralInFlight.current = null;
    });
  }, [loading, user, searchParams, setReferredBy, toast]);

  // The only place that acts on and removes the record of a started payment,
  // checked when the site loads and on every navigation (searchParams is a new
  // object then). The record waits for the customer who started the payment:
  // nobody else is taken to that order. A record made before it kept that
  // customer needs the server's word first; the saved token is no proof,
  // whoever uses this browser has it.
  // openedBy: who has opened the status page. If that is its customer, the
  // record causes no redirect, but stays while the order is pending (an hour at
  // most), so the paid lines leave the cart even if the payment is confirmed
  // after the customer has left that page.
  const { clearPaidOrder } = useCart();
  const customerId = user ? checkoutCustomer(user) : undefined;
  const shownCustomer = useRef(undefined);
  useEffect(() => {
    shownCustomer.current = customerId;
    return () => { shownCustomer.current = undefined; };
  }, [customerId]);
  useEffect(() => {
    // onOwn runs at once with the check that the same payment is still saved
    // and its customer still shown, so two answers cannot both use the record
    const whenOwn = async (saved, onOwn) => {
      const unlabelled = saved.customerId === undefined;
      if (customerId === undefined || isSomebodyElses(saved, customerId)) return;
      if (unlabelled && customerId === null) return;   // nobody can vouch for a guest
      try {
        const order = await ordersAPI.getSelfByRef(saved.orderId, unlabelled ? null : saved.statusToken, customerId);
        const now = loadFromLocalStorage('pendingPayment');
        const same = now?.orderId === saved.orderId && now.timestamp === saved.timestamp;
        if (same && shownCustomer.current === customerId && isPaidBy(saved, customerId, order)) onOwn(order);
      } catch (error) {
        console.error('Pending payment check failed:', error);
      }
    };
    const settle = (saved) => whenOwn(saved, order => {
      if (order.status === 'pending') return;
      const lines = saved.items ?? order.items;
      if (PAID_STATUSES.has(order.status) && lines) clearPaidOrder(saved.orderId, lines);
      removeFromLocalStorage('pendingPayment');
    });

    const pending = loadFromLocalStorage('pendingPayment');
    const urlOrderId = searchParams.get('order');
    const urlPaymentMethod = searchParams.get('method');

    // The order status token is never put into a URL here: the status page
    // reads it from the fragment / this tab / pendingPayment itself
    // (src/utils/orderStatusToken.js). router.push would request the server.
    if (urlOrderId && urlPaymentMethod) {
      if (pending && String(pending.orderId) === String(urlOrderId)) {
        rememberStatusToken(urlOrderId, pending.statusToken, pending.customerId);
        rememberOwnPayment(pending);
        if (customerId !== undefined && !isSomebodyElses(pending, customerId)) {
          saveToLocalStorage('pendingPayment', { ...pending, openedBy: customerId });
        }
        settle(pending);
      }
      if (window.location.pathname !== '/payment/status') {
        router.push(`/payment/status?order=${encodeURIComponent(urlOrderId)}&method=${encodeURIComponent(urlPaymentMethod)}`);
      }
      return;
    }

    // Check localStorage for pending payment
    if (!pending?.orderId) return;
    if (!(pending.timestamp > Date.now() - 60 * 60 * 1000)) {
      removeFromLocalStorage('pendingPayment');
      return;
    }
    if (customerId === undefined || isSomebodyElses(pending, customerId)) return;
    if (pending.openedBy === customerId) {
      settle(pending);
      return;
    }
    // the status page takes the record over from here
    const openStatus = () => router.push(
      `/payment/status?order=${encodeURIComponent(pending.orderId)}&method=${encodeURIComponent(pending.paymentMethod)}`
    );
    if (pending.customerId !== undefined) {
      openStatus();
      return;
    }
    let left = false;
    whenOwn(pending, () => {
      if (left) return;
      saveToLocalStorage('pendingPayment', { ...pending, customerId });
      openStatus();
    });
    return () => { left = true; };
  }, [router, searchParams, customerId, clearPaidOrder]);

  // Disable context menu on all images
  useEffect(() => {
    const preventContextMenu = (e) => {
      if (e.target.tagName === 'IMG') {
        e.preventDefault();
        return false;
      }
    };

    document.addEventListener('contextmenu', preventContextMenu);
    return () => document.removeEventListener('contextmenu', preventContextMenu);
  }, []);

  return null;
}
