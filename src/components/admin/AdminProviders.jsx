'use client';

import { useContext } from 'react';
import { AdminSessionContext, AdminSessionProvider } from '../../context/AdminSessionContext';
import { AdminCatalogProvider } from '../../context/AdminCatalogProvider';
import { PickupPointsProvider } from '../../context/PickupPointsContext';
import { ShippingRatesProvider } from '../../context/ShippingRatesContext';
import { AdminDataProvider } from '../../context/AdminDataContext';
import { AdminProvider } from '../../context/AdminContext';

function AdminScope({ children }) {
  const { adminId } = useContext(AdminSessionContext);
  const enabled = Boolean(adminId);

  return (
    <AdminCatalogProvider key={adminId || 'signed-out'} enabled={enabled}>
      <PickupPointsProvider admin enabled={enabled}>
        <ShippingRatesProvider admin enabled={enabled}>
          <AdminDataProvider>
            <AdminProvider>{children}</AdminProvider>
          </AdminDataProvider>
        </ShippingRatesProvider>
      </PickupPointsProvider>
    </AdminCatalogProvider>
  );
}

export default function AdminProviders({ children }) {
  return <AdminSessionProvider><AdminScope>{children}</AdminScope></AdminSessionProvider>;
}
