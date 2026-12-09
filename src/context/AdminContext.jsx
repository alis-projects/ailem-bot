'use client';

import { createContext, useContext, useMemo } from 'react';
import { AdminDataContext } from './AdminDataContext';
import { CatalogContext } from './CatalogContext';

export const AdminContext = createContext();

export function AdminProvider({ children }) {
  const catalog = useContext(CatalogContext);
  const data = useContext(AdminDataContext);
  const value = useMemo(() => {
    const { loadCatalog, ...catalogValue } = catalog;
    return {
      ...catalogValue,
      ...data,
      loadAllData: async () => {
        await Promise.all([loadCatalog({ lightweight: false }), data.reloadAdminData()]);
      },
    };
  }, [catalog, data]);
  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}
