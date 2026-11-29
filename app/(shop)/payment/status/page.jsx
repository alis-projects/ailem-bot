'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { loadFromLocalStorage } from '../../../../src/utils/helpers';
import { useAppNavigate } from '../../../../src/hooks/useAppNavigate';
import PaymentStatusPage from '../../../../src/components/pages/PaymentStatusPage';

export default function PaymentStatusRoute() {
  const onNavigate = useAppNavigate();
  const searchParams = useSearchParams();
  const orderId = searchParams.get('order');
  const paymentMethod = searchParams.get('method');
  // read in the first render, before GlobalEffects removes pendingPayment
  const [ownPending] = useState(() => {
    if (typeof window === 'undefined' || !orderId) return false;
    const p = loadFromLocalStorage('pendingPayment', null);
    return !!p && String(p.orderId) === String(orderId);
  });

  return (
    <PaymentStatusPage
      orderId={orderId}
      paymentMethod={paymentMethod}
      ownPending={ownPending}
      onNavigate={onNavigate}
    />
  );
}
