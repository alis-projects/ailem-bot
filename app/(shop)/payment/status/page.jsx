'use client';

import { useContext, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAppNavigate } from '../../../../src/hooks/useAppNavigate';
import PaymentStatusPage from '../../../../src/components/pages/PaymentStatusPage';
import { readStatusToken, rememberStatusToken, stripHashFromAddress } from '../../../../src/utils/orderStatusToken';
import { readOwnPayment } from '../../../../src/utils/ownPayment';
import { UserContext } from '../../../../src/context/UserContext';
import { checkoutCustomer } from '../../../../src/services/api';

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
  const [{ token, customerId: keptFor, fromHash }] = useState(() => readStatusToken(orderId));
  // The link serves the customer who opened it (null: a guest), not somebody
  // who signs in here afterwards.
  const { user } = useContext(UserContext);
  const customerId = user ? checkoutCustomer(user) : undefined;
  const [openedBy, setOpenedBy] = useState(keptFor);
  if (openedBy === undefined && customerId !== undefined) setOpenedBy(customerId);
  const statusToken = openedBy !== undefined && openedBy === customerId ? token : null;
  // the payment as this browser started it (pendingPayment, or what
  // GlobalEffects keeps for the tab) — only to clear the payer's own cart
  const [ownPayment] = useState(() => readOwnPayment(orderId));
  useEffect(() => {
    if (!token) return;
    rememberStatusToken(orderId, token, openedBy);
    if (fromHash) stripHashFromAddress();
  }, [orderId, token, openedBy, fromHash]);

  return (
    <PaymentStatusPage
      orderId={orderId}
      paymentMethod={paymentMethod}
      statusToken={statusToken}
      ownPayment={ownPayment}
      onNavigate={onNavigate}
    />
  );
}
