'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAppNavigate } from '../../../../src/hooks/useAppNavigate';
import PaymentStatusPage from '../../../../src/components/pages/PaymentStatusPage';
import { readStatusToken, rememberStatusToken, stripHashFromAddress } from '../../../../src/utils/orderStatusToken';
import { readOwnPayment } from '../../../../src/utils/ownPayment';

export default function PaymentStatusRoute() {
  const onNavigate = useAppNavigate();
  const searchParams = useSearchParams();
  const orderId = searchParams.get('order');
  const paymentMethod = searchParams.get('method');

  // Capture the return token and browser ownership separately for each order.
  return (
    <PaymentStatusForOrder
      key={orderId}
      orderId={orderId}
      paymentMethod={paymentMethod}
      onNavigate={onNavigate}
    />
  );
}

function PaymentStatusForOrder({ orderId, paymentMethod, onNavigate }) {
  // The order's status token comes in the URL fragment (#t=…) of the Payme
  // return link — never in the query, so it is not sent to the server, not
  // logged and not passed on as Referer. It is read during the first render
  // (before GlobalEffects tidies pendingPayment), kept for this tab and the
  // fragment is removed from the address bar.
  const [{ token: statusToken, fromHash }] = useState(() => readStatusToken(orderId));
  // this browser started the payment (pendingPayment, or what GlobalEffects
  // keeps for the tab before removing it) — only to clear the own cart
  const [ownPayment] = useState(() => readOwnPayment(orderId));
  useEffect(() => {
    if (!statusToken) return;
    rememberStatusToken(orderId, statusToken);
    if (fromHash) stripHashFromAddress();
  }, [orderId, statusToken, fromHash]);

  return (
    <PaymentStatusPage
      orderId={orderId}
      paymentMethod={paymentMethod}
      statusToken={statusToken}
      ownPending={ownPayment !== null}
      paidItems={ownPayment?.items ?? null}
      onNavigate={onNavigate}
    />
  );
}
