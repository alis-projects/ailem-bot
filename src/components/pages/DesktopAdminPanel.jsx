import { useContext, useEffect, useMemo, useState } from 'react';
import { AdminContext } from '../../context/AdminContext';
import { checkUploadPermissions } from '../../utils/checkUploadPermissions';
import AdminShell from '../admin/AdminShell';
import adminSections from '../admin/adminSections';
import { AdminExitGuardContext, createExitGuardRegistry } from '../admin/exitGuard';
import { ErrorBoundary } from '../admin/shared';
import ImageModal from '../common/ImageModal';

export default function DesktopAdminPanel({ onLogout }) {
  const [activeSection, setActiveSection] = useState('dashboard');
  const [selectedImage, setSelectedImage] = useState(null);
  const [focusOrderId, setFocusOrderId] = useState(null);
  const exitGuard = useMemo(createExitGuardRegistry, []);
  const {
    products, categories, orders, reviews, loading, error, adminLoading,
    loadAllData, adminLoadError, reloadAdminData
  } = useContext(AdminContext);

  const navigateToSection = async (sectionId) => {
    if (sectionId !== activeSection && await exitGuard.canLeave()) setActiveSection(sectionId);
  };
  const openOrder = async (orderId) => {
    if (await exitGuard.canLeave()) {
      setFocusOrderId(orderId);
      setActiveSection('orders');
    }
  };
  const handleLogout = async () => {
    if (await exitGuard.canLeave()) onLogout?.();
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.checkUploadPermissions = checkUploadPermissions;
      console.log('💡 Diagnostic available: Run checkUploadPermissions() in console to test uploads');
    }
  }, []);

  const stats = {
    orderCount: orders.length,
    productCount: products.length,
    categoryCount: categories.length,
    reviewCount: reviews?.length || 0,
    pendingOrders: orders.filter(o => o.status === 'pending').length || null,
    pendingReviews: reviews?.filter(r => !r.approved).length || null
  };
  const section = adminSections.find(({ id }) => id === activeSection);
  const { Component } = section;
  const sectionProps = {
    dashboard: { onNavigate: navigateToSection },
    orders: {
      onImageClick: setSelectedImage,
      focusOrderId,
      onFocusOrderHandled: () => setFocusOrderId(null)
    },
    users: { onOpenOrder: openOrder }
  };

  return (
    <AdminExitGuardContext.Provider value={exitGuard}>
      <AdminShell
        section={section}
        stats={stats}
        onNavigate={navigateToSection}
        onLogout={handleLogout}
        onRefresh={() => loadAllData?.()}
        refreshing={loading || adminLoading}
        catalogError={error}
        adminLoadError={adminLoadError}
        adminLoading={adminLoading}
        onReloadAdminData={() => reloadAdminData?.()}
        overlay={selectedImage && (
          <ImageModal imageUrl={selectedImage} onClose={() => setSelectedImage(null)} />
        )}
      >
        <ErrorBoundary key={activeSection} fallbackMessage="Ushbu bo'limda xatolik yuz berdi.">
          <Component {...sectionProps[activeSection]} />
        </ErrorBoundary>
      </AdminShell>
    </AdminExitGuardContext.Provider>
  );
}
