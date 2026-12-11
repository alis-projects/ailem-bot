'use client';

import ErrorBoundary from './ErrorBoundary';
import { ToastProvider } from '../context/ToastContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { UserProvider } from '../context/UserContext';
import { CartProvider } from '../context/CartContext';
import GlobalEffects from './GlobalEffects';

export default function Providers({ children }) {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <ConfirmProvider>
          <UserProvider>
            <CartProvider>
              {children}
              <GlobalEffects />
            </CartProvider>
          </UserProvider>
        </ConfirmProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
