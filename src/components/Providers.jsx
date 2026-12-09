'use client';

import ErrorBoundary from './ErrorBoundary';
import { ToastProvider } from '../context/ToastContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { UserProvider } from '../context/UserContext';
import { CatalogProvider } from '../context/CatalogContext';
import { AdminSessionProvider } from '../context/AdminSessionContext';
import { PickupPointsProvider } from '../context/PickupPointsContext';
import { ShippingRatesProvider } from '../context/ShippingRatesContext';
import { CartProvider } from '../context/CartContext';
import GlobalEffects from './GlobalEffects';

export default function Providers({ children }) {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <ConfirmProvider>
          <UserProvider>
            <CatalogProvider>
              <AdminSessionProvider>
                <PickupPointsProvider>
                  <ShippingRatesProvider>
                    <CartProvider>
                      {children}
                      <GlobalEffects />
                    </CartProvider>
                  </ShippingRatesProvider>
                </PickupPointsProvider>
              </AdminSessionProvider>
            </CatalogProvider>
          </UserProvider>
        </ConfirmProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
