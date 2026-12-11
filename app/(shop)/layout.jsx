import { StorefrontCatalogProvider } from '../../src/context/CatalogContext';
import ClientShopLayout from '../../src/components/layout/ClientShopLayout';

export default function ShopLayout({ children }) {
  return (
    <StorefrontCatalogProvider>
      <ClientShopLayout>{children}</ClientShopLayout>
    </StorefrontCatalogProvider>
  );
}
