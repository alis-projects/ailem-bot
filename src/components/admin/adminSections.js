import {
  AlertCircle, BarChart3, Bell, ClipboardList, Gift, Home, Image, LayoutGrid,
  MapPin, MessageCircle, Package, Settings, ShoppingBag, Star, Truck, Users
} from 'lucide-react';
import {
  AnalyticsSection, AuditLogsSection, BonusSettingsSection, DashboardSection,
  InventorySettingsSection, OrdersSection, ProductsSection, ReviewsSection,
  SettingsSection, StockRequestsSection, SupportSection, UsersSection, WalkInCustomersSection
} from './sections';
import CategoriesSection from './sections/CategoriesSection';
import { PickupPointsContent, ShippingRatesContent } from './sections/DeliverySettingsSection';
import { PromotionsContent } from './sections/PromotionsSection';

const adminSections = [
  {
    id: 'dashboard',
    label: 'Boshqaruv paneli',
    Icon: Home,
    Component: DashboardSection,
    description: "Do'koningiz ko'rsatkichlari sharhi"
  },
  {
    id: 'orders',
    label: 'Buyurtmalar',
    Icon: ShoppingBag,
    Component: OrdersSection,
    badge: 'pendingOrders',
    description: ({ orderCount }) => `Jami ${orderCount} buyurtma`
  },
  {
    id: 'products',
    label: 'Mahsulotlar',
    Icon: Package,
    Component: ProductsSection,
    count: 'productCount',
    description: ({ productCount }) => `Katalogda ${productCount} mahsulot`
  },
  {
    id: 'stock-requests',
    label: "Ombor so'rovlari",
    Icon: AlertCircle,
    Component: StockRequestsSection,
    description: "Omborda yo'q mahsulotlar uchun mijozlar navbati"
  },
  {
    id: 'categories',
    label: 'Kategoriyalar',
    Icon: LayoutGrid,
    Component: CategoriesSection,
    count: 'categoryCount',
    description: ({ categoryCount }) => `${categoryCount} ta mahsulot kategoriyasi`
  },
  {
    id: 'reviews',
    label: 'Sharhlar',
    Icon: Star,
    Component: ReviewsSection,
    badge: 'pendingReviews',
    description: ({ reviewCount }) => `${reviewCount} ta mijoz sharhi`
  },
  {
    id: 'users',
    label: 'Foydalanuvchilar',
    Icon: Users,
    Component: UsersSection,
    description: 'Mijozlar va administratorlarni boshqarish'
  },
  {
    id: 'walk-in-customers',
    hiddenInMenu: true,
    label: "Do'kondagi mijozlar",
    Icon: Users,
    Component: WalkInCustomersSection,
    description: "SMS marketing uchun do'kondagi mijozlar"
  },
  {
    id: 'bonus-settings',
    label: 'Bonus sozlamalari',
    Icon: Gift,
    Component: BonusSettingsSection,
    description: 'Taklif va xarid mukofotlarini sozlash'
  },
  {
    id: 'inventory-settings',
    label: 'Ombor ogohlantirishlari',
    Icon: Bell,
    Component: InventorySettingsSection
  },
  {
    id: 'promotions',
    label: 'Aksiyalar',
    Icon: Image,
    Component: PromotionsContent,
    description: 'Bannerlar va ilova sozlamalarini boshqarish'
  },
  {
    id: 'pickup-points',
    label: 'Olib ketish punktlari',
    Icon: MapPin,
    Component: PickupPointsContent,
    description: 'Kuryer olib ketish punktlarini boshqarish'
  },
  {
    id: 'shipping-rates',
    label: 'Yetkazib berish narxlari',
    Icon: Truck,
    Component: ShippingRatesContent,
    description: "Hududlar bo'yicha yetkazib berish narxini sozlash"
  },
  {
    id: 'analytics',
    label: 'Tahlil',
    Icon: BarChart3,
    Component: AnalyticsSection,
    description: 'Batafsil biznes tahlili'
  },
  {
    id: 'audit-logs',
    label: 'Audit tarixi',
    Icon: ClipboardList,
    Component: AuditLogsSection
  },
  {
    id: 'support',
    label: "Qo'llab-quvvatlash chati",
    Icon: MessageCircle,
    Component: SupportSection,
    description: 'Foydalanuvchilar bilan muloqot'
  },
  {
    id: 'settings',
    label: 'Sozlamalar',
    Icon: Settings,
    Component: SettingsSection,
    description: 'Tizim konfiguratsiyasi va sozlamalari'
  }
];

export default adminSections;
