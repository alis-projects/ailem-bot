'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAppNavigate } from '../../../../src/hooks/useAppNavigate';
import PaymentStatusPage from '../../../../src/components/pages/PaymentStatusPage';

export default function PaymentStatusRoute() {
  const onNavigate = useAppNavigate();
  const searchParams = useSearchParams();
  const orderId = searchParams.get('order');
  const paymentMethod = searchParams.get('method');
  const urlToken = searchParams.get('t');

  // The order's status token (from the Payme return link) is kept for this
  // tab only and removed from the address bar, so it is not shared by
  // copying the link or kept in the browser history.
  const storageKey = orderId ? `orderStatusToken:${orderId}` : null;
  const [statusToken] = useState(() => {
    if (urlToken) return urlToken;
    try { return storageKey ? sessionStorage.getItem(storageKey) : null; } catch { return null; }
  });
  useEffect(() => {
    if (!urlToken || !storageKey) return;
    try { sessionStorage.setItem(storageKey, urlToken); } catch { /* private mode */ }
    const url = new URL(window.location.href);
    url.searchParams.delete('t');
    window.history.replaceState(window.history.state, '', url.pathname + url.search);
  }, [urlToken, storageKey]);

  return (
    <PaymentStatusPage
      orderId={orderId}
      paymentMethod={paymentMethod}
      statusToken={statusToken}
      onNavigate={onNavigate}
    />
  );
}
