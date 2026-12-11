'use client';

import { useAppNavigate } from '../../../src/hooks/useAppNavigate';
import CheckoutPage from '../../../src/components/pages/CheckoutPage';
import { PickupPointsProvider } from '../../../src/context/PickupPointsContext';
import { ShippingRatesProvider } from '../../../src/context/ShippingRatesContext';

export default function CheckoutRoute() {
  const onNavigate = useAppNavigate();
  return (
    <PickupPointsProvider>
      <ShippingRatesProvider>
        <CheckoutPage onNavigate={onNavigate} />
      </ShippingRatesProvider>
    </PickupPointsProvider>
  );
}
