import { useContext, useEffect, useState, useCallback } from 'react';
import { t } from "../../utils/translation-fallback";
import { Truck, Shield } from 'lucide-react';
import { UserContext } from '../../context/UserContext';
import { CatalogContext } from '../../context/CatalogContext';
import { CartContext } from '../../context/CartContext';
import ProductCard from '../product/ProductCard';
import SkeletonCard from '../common/SkeletonCard';
import CountdownTimer from '../common/CountdownTimer';
import Carousel from '../common/Carousel';
import { storefrontAPI } from '../../services/storefront';
import { loadFromLocalStorage, saveToLocalStorage, parseSaleEnd } from '../../utils/helpers';
import { useProducts } from '../../hooks/useProducts';

const HomePage = ({ onNavigate, ssrProducts, ssrCategories, ssrSettings }) => {
  const { categories, loading } = useContext(CatalogContext);
  const { toggleFavorite, isFavorite } = useContext(UserContext);
  const { addToCart } = useContext(CartContext);
  const { featuredProducts } = useProducts();

  // Use SSR data as fallback while client-side data loads
  const displayCategories = loading ? (ssrCategories || []) : categories;
  const displayProducts = loading ? (ssrProducts || []) : featuredProducts;

  // Quick add to cart: if product has variants, navigate to product page; otherwise add directly
  const handleQuickAddToCart = useCallback((product) => {
    const hasVariants = (product.variants && product.variants.length > 0) ||
                       (product.colors && product.colors.length > 0) ||
                       (product.sizes && product.sizes.length > 0);
    if (hasVariants) {
      onNavigate('product', { productId: product.id });
    } else {
      addToCart(product, 1, null, null);
    }
  }, [onNavigate, addToCart]);

  const [fallbackSettings, setFallbackSettings] = useState(null);

  // SSR settings include an authoritative empty list or disabled timer.
  // Fetch in the browser only when SSR could not get the public settings.
  useEffect(() => {
    if (ssrSettings) return;
    const controller = new AbortController();
    const cachedBanners = loadFromLocalStorage('cachedBanners');
    const legacyBanner = loadFromLocalStorage('cachedSaleBanner');
    setFallbackSettings({
      banners: Array.isArray(cachedBanners) ? cachedBanners : legacyBanner ? [legacyBanner] : [],
      saleTimer: loadFromLocalStorage('cachedSaleTimer') || null
    });

    storefrontAPI.getSettings(controller.signal).then(settings => {
      if (controller.signal.aborted) return;
      setFallbackSettings(settings);
      saveToLocalStorage('cachedBanners', settings.banners);
      saveToLocalStorage('cachedSaleTimer', settings.saleTimer);
    }).catch(error => {
      if (!controller.signal.aborted) console.error('Failed to load storefront settings:', error);
    });
    return () => controller.abort();
  }, [ssrSettings]);

  const { banners = [], saleTimer = null } = ssrSettings || fallbackSettings || {};

  // Tashkent wall clock (parseSaleEnd); unreadable → no countdown
  const saleEndDate = saleTimer && Number.isFinite(parseSaleEnd(saleTimer.endDate)) ? new Date(parseSaleEnd(saleTimer.endDate)) : null;

  // Show loading state if no data yet (AFTER all hooks are called)
  if (loading && displayCategories.length === 0 && displayProducts.length === 0) {
    return (
      <div className="pb-20 px-4 pt-8">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-gray-600">{t('common.loading')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-20 lg:pb-8 bg-[#f5f5f5] min-h-screen">
      {/* Hero Banner Carousel - Only show if there are enabled banners */}
      <Carousel banners={banners} autoSlideInterval={5000} onNavigate={onNavigate} />

      {/* Delivery & Trust Info Banner */}
      <div className="mx-4 mb-4 bg-white rounded-xl shadow-sm border border-gray-100 p-4">
        <div className="flex items-center justify-around gap-2 text-center">
          <div className="flex flex-col items-center gap-1">
            <Truck className="w-5 h-5 text-accent" />
            <span className="text-xs font-medium text-gray-700">{t('home.fastDelivery') || 'Tez yetkazish'}</span>
          </div>
          <div className="w-px h-8 bg-gray-200" />
          <div className="flex flex-col items-center gap-1">
            <Shield className="w-5 h-5 text-accent" />
            <span className="text-xs font-medium text-gray-700">{t('home.guarantee') || 'Kafolat'}</span>
          </div>
        </div>
      </div>

      {/* Countdown Timer - Only show if timer is enabled */}
      {saleTimer && saleTimer.enabled && saleEndDate && (
        <div className="bg-white shadow-md py-6 px-4 mb-4">
          <h3 className="text-center font-semibold text-gray-700 mb-3">{t('home.saleEnds')}</h3>
          <CountdownTimer endDate={saleEndDate} />
        </div>
      )}

      {/* Categories */}
      <div className="px-4 mb-4">
        <h3 className="text-xl font-bold tracking-tight mb-4 mt-4">{t('nav.categories')}</h3>
        <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
          {displayCategories.length > 0 ? displayCategories.filter(category => category.visible !== false).map((category) => (
            <button
              key={category.id}
              onClick={() => {
                onNavigate('shop', { category: category.name });
              }}
              className="flex flex-col items-center justify-center gap-3 p-5 bg-white rounded-2xl border border-gray-100 shadow-sm hover:border-accent hover:shadow-md hover:-translate-y-1 transition-all duration-200 aspect-square"
            >
              <div className="w-20 h-20 flex items-center justify-center">
                <img
                  src={category.image}
                  alt=""
                  className="w-full h-full object-contain"
                  onError={(e) => {
                    e.target.style.display = 'none';
                  }}
                />
              </div>
              <span className="text-xs font-semibold text-gray-900 text-center leading-tight h-8 flex items-center justify-center">
                {category.name.toLowerCase().replace(/(?:^|\s)\S/g, a => a.toUpperCase())}
              </span>
            </button>
          )) : (
            <div className="col-span-full text-center py-8">
              <p className="text-gray-500 mb-4">{t('common.loading')}</p>
              <button
                onClick={() => onNavigate('shop')}
                className="bg-accent text-white px-6 py-2 rounded-lg font-semibold"
              >
                {t('shop.allProducts')}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Featured Products */}
      <div className="px-4">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-xl font-bold tracking-tight">{t('home.bestSellers')}</h3>
          <button
            onClick={() => onNavigate('shop')}
            className="text-[#C81A1C] font-semibold hover:underline"
          >
            {t('home.viewAll')}
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {loading && displayProducts.length === 0
            ? Array.from({ length: 6 }).map((_, i) => <SkeletonCard key={i} />)
            : displayProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                onView={(id) => onNavigate('product', { productId: id })}
                isFavorite={isFavorite(product.id)}
                onToggleFavorite={toggleFavorite}
                onQuickAddToCart={handleQuickAddToCart}
              />
            ))}
        </div>
      </div>
    </div>
  );
};

export default HomePage;
