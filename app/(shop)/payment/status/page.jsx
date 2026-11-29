'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { loadFromLocalStorage } from '../../../../src/utils/helpers';
import { useAppNavigate } from '../../../../src/hooks/useAppNavigate';
import PaymentStatusPage from '../../../../src/components/pages/PaymentStatusPage';

export default function PaymentStatusRoute() {
  const onNavigate = useAppNavigate();
  const searchParams = useSearchParams();
  const orderId = searchParams.get('order');
  const paymentMethod = searchParams.get('method');
  // this browser started the payment of this order: pendingPayment (if the
  // page renders first) or the flag GlobalEffects keeps for the tab before it
  // removes pendingPayment — used only to clear the own cart
  const [ownPending] = useState(() => {
    if (typeof window === 'undefined' || !orderId) return false;
    const p = loadFromLocalStorage('pendingPayment', null);
    if (p && String(p.orderId) === String(orderId)) return true;
    try { return sessionStorage.getItem(`ownPayment:${orderId}`) === '1'; } catch { return false; }
  });

  // links created while #45 was live carry a status token in the fragment
  // (#t=…); this version does not use it — remove it from the address bar
  useEffect(() => {
    if (/(^#|&)t=/.test(window.location.hash)) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
  }, []);

  return (
    <PaymentStatusPage
      orderId={orderId}
      paymentMethod={paymentMethod}
      ownPending={ownPending}
      onNavigate={onNavigate}
    />
  );
}
