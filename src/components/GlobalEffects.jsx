'use client';

import { useEffect, useRef, useContext } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { UserContext } from '../context/UserContext';
import { loadFromLocalStorage, removeFromLocalStorage, saveToLocalStorage } from '../utils/helpers';
import { useToast } from '../context/ToastContext';
import { rememberStatusToken } from '../utils/orderStatusToken';
import { isPaidBy, isSomebodyElses, rememberOwnPayment } from '../utils/ownPayment';
import { checkoutCustomer, ordersAPI } from '../services/api';

const REFERRAL_TTL = 30 * 24 * 60 * 60 * 1000;
const PENDING_REFERRAL = 'pendingReferral';

// A payment saved without its customer: is it the shown customer's? Only the
// server can tell, asked without the saved token. onOwn runs at once with the
// check that the same payment is still saved, so two answers cannot both use it.
async function whenOwnPayment(saved, customerId, onOwn) {
  if (!customerId) return;   // nobody can vouch for a guest
  try {
    const order = await ordersAPI.getSelfByRef(saved.orderId, null, customerId);
    const now = loadFromLocalStorage('pendingPayment');
    const same = now?.orderId === saved.orderId && now.timestamp === saved.timestamp;
    if (same && isPaidBy(saved, customerId, order)) onOwn();
  } catch (error) {
    console.error('Pending payment check failed:', error);
  }
}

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

  // Check for pending payment when app loads. The record waits for the customer
  // who started the payment: nobody else is taken to that order. A record made
  // before it kept that customer needs the server's word first; the saved token
  // is no proof, whoever uses this browser has it.
  const customerId = user ? checkoutCustomer(user) : undefined;
  useEffect(() => {
    const urlOrderId = searchParams.get('order');
    const urlPaymentMethod = searchParams.get('method');

    // The order status token is never put into a URL here: the status page
    // reads it from the fragment / this tab / pendingPayment itself
    // (src/utils/orderStatusToken.js). router.push would request the server.
    if (urlOrderId && urlPaymentMethod) {
      const pending = loadFromLocalStorage('pendingPayment');
      if (pending && String(pending.orderId) === String(urlOrderId)) {
        rememberStatusToken(urlOrderId, pending.statusToken, pending.customerId);
        rememberOwnPayment(pending);
        // Whoever opened this page, the record is done only for its customer
        if (pending.customerId === undefined) {
          whenOwnPayment(pending, customerId, () => removeFromLocalStorage('pendingPayment'));
        } else if (pending.customerId === customerId) {
          removeFromLocalStorage('pendingPayment');
        }
      }
      if (window.location.pathname !== '/payment/status') {
        router.push(`/payment/status?order=${encodeURIComponent(urlOrderId)}&method=${encodeURIComponent(urlPaymentMethod)}`);
      }
      return;
    }

    // Check localStorage for pending payment
    const pendingPayment = loadFromLocalStorage('pendingPayment');
    if (pendingPayment?.orderId) {
      const { orderId, paymentMethod, statusToken, timestamp } = pendingPayment;
      const oneHourAgo = Date.now() - 60 * 60 * 1000;
      if (timestamp > oneHourAgo) {
        if (customerId === undefined || isSomebodyElses(pendingPayment, customerId)) return;
        const openStatus = () => {
          rememberStatusToken(orderId, statusToken, pendingPayment.customerId);
          rememberOwnPayment(pendingPayment);
          removeFromLocalStorage('pendingPayment');
          router.push(
            `/payment/status?order=${encodeURIComponent(orderId)}&method=${encodeURIComponent(paymentMethod)}`
          );
        };
        if (pendingPayment.customerId !== undefined) return openStatus();

        let left = false;
        whenOwnPayment(pendingPayment, customerId, () => { if (!left) openStatus(); });
        return () => { left = true; };
      } else {
        removeFromLocalStorage('pendingPayment');
      }
    }
  }, [router, searchParams, customerId]);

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
