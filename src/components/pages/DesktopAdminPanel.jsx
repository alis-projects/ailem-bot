import React, { useState, useContext, useEffect, useMemo, useRef } from 'react';
import { marked } from 'marked';

// Configure marked for proper line breaks
marked.setOptions({
  breaks: true,  // Convert \n to <br>
  gfm: true      // GitHub Flavored Markdown
});

import { t } from "../../utils/translation-fallback";
import {
  Shield, Package, Star, Users as UsersIcon, CheckCircle, XCircle,
  Edit, Trash2, Plus, ChevronRight, Edit2, ShoppingBag, Truck, Gift,
  Image, MapPin, Clock, Phone, Copy, DollarSign, LayoutGrid, Upload,
  TrendingUp, TrendingDown, BarChart3, Calendar, AlertTriangle, AlertCircle,
  Menu, X, Home, Settings, Bell, Save, MoveUp, MoveDown, ImagePlus,
  Download, FileDown, RotateCw, Printer, Search, ClipboardList,
  MessageCircle
} from 'lucide-react';
import { AdminContext } from '../../context/AdminContext';
import { PickupPointsContext } from '../../context/PickupPointsContext';
import { ShippingRatesContext } from '../../context/ShippingRatesContext';
import { useToast } from '../../context/ToastContext';
import { useConfirm } from '../../context/ConfirmContext';
import { formatPrice, formatDate, loadFromLocalStorage, saveToLocalStorage } from '../../utils/helpers';
import { calculateAnalytics, getRevenueChartData } from '../../utils/analytics';
import { generateVariants, updateVariantStock, updateVariantImage, updateVariantPrice, getTotalVariantStock, getLowStockVariants, getOutOfStockVariants } from '../../utils/variants';
import { settingsAPI, storageAPI, usersAPI } from '../../services/api';
import { exportOrders, exportOrderItems, exportProducts, exportUsers, exportReviews } from '../../utils/csvExport';
import { notifyUserOrderStatus, notifyReferrerReward, notifyAdminLowStock } from '../../services/telegram';
import { notifyProductBackInStock } from '../../services/stockNotifications';
import { printShippingLabel, printMultipleLabels } from '../../utils/shippingLabel';
import { printPackingSlip, printMultiplePackingSlips } from '../../utils/packingSlip';
import { supabase } from '../../lib/supabase';
import ImageModal from '../common/ImageModal';
import { checkUploadPermissions } from '../../utils/checkUploadPermissions';

// Import modular admin sections
import {
  DashboardSection,
  OrdersSection,
  StockRequestsSection,
  ReviewsSection,
  UsersSection,
  AnalyticsSection,
  BonusSettingsSection,
  InventorySettingsSection,
  SettingsSection,
  AuditLogsSection,
  WalkInCustomersSection,
  ProductsSection,
  SupportSection
} from '../admin/sections';
import { ErrorBoundary } from '../admin/shared';
import CategoriesSection from '../admin/sections/CategoriesSection';
import { PickupPointsContent, ShippingRatesContent } from '../admin/sections/DeliverySettingsSection';
import { PromotionsContent } from '../admin/sections/PromotionsSection';
import { AdminExitGuardContext, createExitGuardRegistry } from '../admin/exitGuard';

const DesktopAdminPanel = ({ onLogout }) => {
  const [activeSection, setActiveSection] = useState('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [selectedImage, setSelectedImage] = useState(null);
  // Admin theme: null = follow OS (prefers-color-scheme); 'light'/'dark' = explicit override
  const [theme, setTheme] = useState(null);
  useEffect(() => {
    const saved = loadFromLocalStorage('admin_theme', null);
    if (saved === 'light' || saved === 'dark') setTheme(saved);
  }, []);
  const toggleTheme = () => {
    setTheme(prev => {
      const current = prev || (typeof window !== 'undefined'
        && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      const next = current === 'dark' ? 'light' : 'dark';
      saveToLocalStorage('admin_theme', next);
      return next;
    });
  };
  const { products, categories, orders, reviews, users, loading, error, adminLoading, loadAllData, addProduct, updateProduct, deleteProduct, approveReview, deleteReview, adminLoadError, reloadAdminData } = useContext(AdminContext);
  const toast = useToast();
  const confirm = useConfirm();

  // Sections with unsaved work (e.g. a category draft) can veto leaving them
  const exitGuard = useMemo(createExitGuardRegistry, []);
  const navigateToSection = async (sectionId) => {
    if (sectionId === activeSection) return;
    if (await exitGuard.canLeave()) setActiveSection(sectionId);
  };
  // «Foydalanuvchilar» → open one order's card in «Buyurtmalar»
  const [focusOrderId, setFocusOrderId] = useState(null);
  const openOrder = async (orderId) => {
    if (await exitGuard.canLeave()) {
      setFocusOrderId(orderId);
      setActiveSection('orders');
    }
  };
  const handleLogout = async () => {
    if (await exitGuard.canLeave()) onLogout?.();
  };

  // Expose diagnostic utility to browser console
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.checkUploadPermissions = checkUploadPermissions;
      console.log('💡 Diagnostic available: Run checkUploadPermissions() in console to test uploads');
    }
  }, []);

  const refreshing = loading || adminLoading;
  const refresh = () => loadAllData?.();

  // Calculate stats
  const pendingOrders = orders.filter(o => o.status === 'pending').length;
  const approvedOrders = orders.filter(o => o.status === 'approved').length;
  const shippedOrders = orders.filter(o => o.status === 'shipped').length;
  const pendingReviews = reviews?.filter(r => !r.approved).length || 0;
  const totalRevenue = orders
    .filter(o => o.status === 'approved' || o.status === 'shipped')
    .reduce((sum, order) => sum + order.total, 0);

  const menuItems = [
    {
      id: 'dashboard',
      label: 'Boshqaruv paneli',
      icon: Home,
      color: 'text-accent'
    },
    {
      id: 'orders',
      label: 'Buyurtmalar',
      icon: ShoppingBag,
      color: 'text-green-600',
      badge: pendingOrders > 0 ? pendingOrders : null
    },
    {
      id: 'products',
      label: 'Mahsulotlar',
      icon: Package,
      color: 'text-purple-600',
      count: products.length
    },
    {
      id: 'stock-requests',
      label: 'Ombor so\'rovlari',
      icon: AlertCircle,
      color: 'text-red-600'
    },
    {
      id: 'categories',
      label: 'Kategoriyalar',
      icon: LayoutGrid,
      color: 'text-orange-600',
      count: categories.length
    },
    {
      id: 'reviews',
      label: 'Sharhlar',
      icon: Star,
      color: 'text-yellow-600',
      badge: pendingReviews > 0 ? pendingReviews : null
    },
    {
      id: 'users',
      label: 'Foydalanuvchilar',
      icon: UsersIcon,
      color: 'text-indigo-600'
    },
    {
      id: 'walk-in-customers',
      label: 'Do\'kondagi mijozlar',
      icon: UsersIcon,
      color: 'text-emerald-600'
    },
    {
      id: 'bonus-settings',
      label: 'Bonus sozlamalari',
      icon: Gift,
      color: 'text-rose-600'
    },
    {
      id: 'inventory-settings',
      label: 'Ombor ogohlantirishlari',
      icon: Bell,
      color: 'text-orange-600'
    },
    {
      id: 'promotions',
      label: 'Aksiyalar',
      icon: Image,
      color: 'text-pink-600'
    },
    {
      id: 'pickup-points',
      label: 'Olib ketish punktlari',
      icon: MapPin,
      color: 'text-accent'
    },
    {
      id: 'shipping-rates',
      label: 'Yetkazib berish narxlari',
      icon: Truck,
      color: 'text-cyan-600'
    },
    {
      id: 'analytics',
      label: 'Tahlil',
      icon: BarChart3,
      color: 'text-teal-600'
    },
    {
      id: 'audit-logs',
      label: 'Audit tarixi',
      icon: ClipboardList,
      color: 'text-slate-600'
    },
    {
      id: 'support',
      label: 'Qo\'llab-quvvatlash chati',
      icon: MessageCircle,
      color: 'text-blue-600'
    },
    {
      id: 'settings',
      label: 'Sozlamalar',
      icon: Settings,
      color: 'text-gray-600'
    }
  ];

  return (
    <AdminExitGuardContext.Provider value={exitGuard}>
    <div className="admin-ui flex h-screen" data-theme={theme || undefined}>
      {/* Sidebar */}
      <div
        className={`${sidebarCollapsed ? 'w-16' : 'w-60'} transition-all duration-300 flex flex-col`}
        style={{ background: 'var(--sidebar)', borderRight: '1px solid var(--border)' }}
      >
        {/* Sidebar Header */}
        <div className="p-3.5" style={{ borderBottom: '1px solid var(--border)' }}>
          <div className="flex items-center justify-between">
            {!sidebarCollapsed && (
              <div className="flex items-center gap-2.5">
                <div style={{ width: 27, height: 27, borderRadius: 7, background: 'var(--accent)', display: 'grid', placeItems: 'center', color: '#fff', fontWeight: 800, fontSize: 15 }}>a</div>
                <div>
                  <h1 className="font-bold" style={{ fontSize: 15, color: 'var(--text)', letterSpacing: '-.01em', lineHeight: 1.1, margin: 0 }}>Ailem</h1>
                  <p style={{ fontSize: 11, color: 'var(--text-3)', margin: '-1px 0 0' }}>Admin panel</p>
                </div>
              </div>
            )}
            <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)} className="a-btn" style={{ padding: 6 }} aria-label="Menyuni yig'ish">
              {sidebarCollapsed ? <Menu className="w-4 h-4" /> : <X className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 p-2 space-y-0.5" style={{ overflowY: 'auto' }}>
          {menuItems.map((item) => {
            const IconComponent = item.icon;
            const isActive = activeSection === item.id;

            return (
              <button
                key={item.id}
                onClick={() => navigateToSection(item.id)}
                className={`a-nav ${isActive ? 'a-nav-active' : ''}`}
                title={sidebarCollapsed ? item.label : undefined}
              >
                <IconComponent style={{ width: 17, height: 17, flex: 'none' }} />
                {!sidebarCollapsed && (
                  <>
                    <span className="flex-1 text-left">{item.label}</span>
                    {item.badge && (
                      <span className="a-count" style={{ color: '#fff', background: 'var(--accent)', borderColor: 'var(--accent)' }}>
                        {item.badge}
                      </span>
                    )}
                    {item.count && !item.badge && (
                      <span className="a-count">{item.count}</span>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <header className="px-6" style={{ height: 58, borderBottom: '1px solid var(--border)', background: 'var(--surface)', display: 'flex', alignItems: 'center', flex: 'none' }}>
          <div className="flex-1 flex items-center justify-between">
            <div>
              <h2 className="font-semibold" style={{ fontSize: 15, color: 'var(--text)', letterSpacing: '-.01em', margin: 0 }}>
                {menuItems.find(item => item.id === activeSection)?.label || ''}
              </h2>
              <p style={{ fontSize: 12, color: 'var(--text-3)', margin: 0 }}>
                {activeSection === 'dashboard' && 'Do\'koningiz ko\'rsatkichlari sharhi'}
                {activeSection === 'orders' && `Jami ${orders.length} buyurtma`}
                {activeSection === 'products' && `Katalogda ${products.length} mahsulot`}
                {activeSection === 'stock-requests' && 'Omborda yo\'q mahsulotlar uchun mijozlar navbati'}
                {activeSection === 'categories' && `${categories.length} ta mahsulot kategoriyasi`}
                {activeSection === 'reviews' && `${reviews?.length || 0} ta mijoz sharhi`}
                {activeSection === 'users' && 'Mijozlar va administratorlarni boshqarish'}
                {activeSection === 'walk-in-customers' && 'SMS marketing uchun do\'kondagi mijozlar'}
                {activeSection === 'bonus-settings' && 'Taklif va xarid mukofotlarini sozlash'}
                {activeSection === 'promotions' && 'Bannerlar va ilova sozlamalarini boshqarish'}
                {activeSection === 'pickup-points' && 'Kuryer olib ketish punktlarini boshqarish'}
                {activeSection === 'shipping-rates' && 'Hududlar bo\'yicha yetkazib berish narxini sozlash'}
                {activeSection === 'analytics' && 'Batafsil biznes tahlili'}
                {activeSection === 'support' && 'Foydalanuvchilar bilan muloqot'}
                {activeSection === 'settings' && 'Tizim konfiguratsiyasi va sozlamalari'}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button type="button" onClick={refresh} disabled={refreshing} className="a-btn" style={{ padding: 8 }} title="Ma'lumotlarni yangilash" aria-label="Ma'lumotlarni yangilash">
                <RotateCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
              <button onClick={toggleTheme} className="a-btn" style={{ padding: 8 }} title="Yorug'/qorong'i mavzu" aria-label="Mavzuni almashtirish">
                <svg viewBox="0 0 24 24" style={{ width: 16, height: 16, stroke: 'currentColor', fill: 'none', strokeWidth: 1.7 }}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
              </button>
              <button className="a-btn" style={{ padding: 8, position: 'relative' }} aria-label="Bildirishnomalar">
                <Bell className="w-4 h-4" />
                <span style={{ position: 'absolute', top: 7, right: 8, width: 6, height: 6, borderRadius: '50%', background: 'var(--accent)', border: '1.5px solid var(--surface)' }}></span>
              </button>
              <div className="flex items-center gap-2.5" style={{ paddingLeft: 4 }}>
                <div className="text-right">
                  <p style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text)', margin: 0, lineHeight: 1.15 }}>Admin</p>
                  <p style={{ fontSize: 11, color: 'var(--text-3)', margin: 0 }}>Administrator</p>
                </div>
                <div style={{ width: 30, height: 30, borderRadius: '50%', background: 'linear-gradient(135deg,var(--accent),#ff8a3d)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700 }}>A</div>
                <button onClick={handleLogout} className="a-btn" style={{ marginLeft: 4 }} title="Admin paneldan chiqish">
                  Chiqish
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* Content Area */}
        {refreshing && (
          <p role="status" className="px-6 py-2 text-sm" style={{ color: 'var(--text-3)' }}>
            Ma&apos;lumotlar yuklanmoqda…
          </p>
        )}
        <main className="flex-1 overflow-auto p-6" aria-busy={Boolean(refreshing)}>
          {error && (
            <div role="alert" className="a-card" style={{ padding: 12, marginBottom: 12, borderLeft: '4px solid var(--danger)' }}>
              Katalog yuklanmadi. Ma&apos;lumotlarni yangilash orqali qayta urinib ko&apos;ring.
            </div>
          )}
          {adminLoadError && (
            <div role="alert" className="a-card flex items-center justify-between gap-3" style={{ padding: 12, marginBottom: 12, borderLeft: '4px solid var(--danger)' }}>
              <span style={{ color: 'var(--text)' }}>
                {adminLoadError.includes('orders') && adminLoadError.includes('users') ? 'Buyurtmalar va mijozlar'
                  : adminLoadError.includes('orders') ? 'Buyurtmalar' : 'Mijozlar'} yuklanmadi — ko'rsatkichlar va ro'yxatlar to'liq emas.
              </span>
              <button className="a-btn a-btn-primary" onClick={() => reloadAdminData?.()} disabled={adminLoading}>Qayta yuklash</button>
            </div>
          )}
          <ErrorBoundary key={activeSection} fallbackMessage={`Ushbu bo'limda xatolik yuz berdi.`}>
            {/* Modular components */}
            {activeSection === 'dashboard' && <DashboardSection onNavigate={navigateToSection} />}
            {activeSection === 'orders' && <OrdersSection onImageClick={setSelectedImage} focusOrderId={focusOrderId} onFocusOrderHandled={() => setFocusOrderId(null)} />}
            {activeSection === 'stock-requests' && <StockRequestsSection />}
            {activeSection === 'reviews' && <ReviewsSection />}
            {activeSection === 'users' && <UsersSection onOpenOrder={openOrder} />}
            {activeSection === 'walk-in-customers' && <WalkInCustomersSection />}
            {activeSection === 'analytics' && <AnalyticsSection />}
            {activeSection === 'bonus-settings' && <BonusSettingsSection />}
            {activeSection === 'inventory-settings' && <InventorySettingsSection />}
            {activeSection === 'settings' && <SettingsSection />}
            {activeSection === 'audit-logs' && <AuditLogsSection />}
            {activeSection === 'support' && <SupportSection />}

            {/* Extracted sections */}
            {activeSection === 'products' && <ProductsSection />}
            {activeSection === 'categories' && <CategoriesSection />}
            {/* Inline components (complex, to be extracted later) */}
            {activeSection === 'promotions' && <PromotionsContent />}
            {activeSection === 'pickup-points' && <PickupPointsContent />}
            {activeSection === 'shipping-rates' && <ShippingRatesContent />}
          </ErrorBoundary>
        </main>
      </div>

      {/* Image Modal for viewing payment screenshots and product images */}
      {selectedImage && (
        <ImageModal
          imageUrl={selectedImage}
          onClose={() => setSelectedImage(null)}
        />
      )}
    </div>
    </AdminExitGuardContext.Provider>
  );

  // Dashboard Content Component
};

export default DesktopAdminPanel;
