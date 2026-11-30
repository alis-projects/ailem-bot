import { findCartVariant } from './variants';
// Safe localStorage wrapper for Telegram Desktop compatibility
// Telegram Desktop disables localStorage in WebView, causing DOMException
const safeLocalStorage = (() => {
  try {
    const test = '__storage_test__';
    window.localStorage.setItem(test, test);
    window.localStorage.removeItem(test);
    return window.localStorage;
  } catch {
    console.warn('⚠️ localStorage not available (Telegram Desktop), using in-memory fallback');
    // In-memory fallback for Telegram Desktop
    const storage = {};
    return {
      getItem: (key) => storage[key] || null,
      setItem: (key, value) => { storage[key] = value; },
      removeItem: (key) => { delete storage[key]; },
      clear: () => { Object.keys(storage).forEach(key => delete storage[key]); }
    };
  }
})();

// Format price to display with currency (so'm - Uzbek Som)
export const formatPrice = (price) => {
  // Use space as thousand separator (190 000 instead of 190,000)
  return `${Math.round(price).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so'm`;
};

// Calculate discount percentage
export const calculateDiscountPercentage = (originalPrice, currentPrice) => {
  if (!originalPrice || originalPrice <= currentPrice) return 0;
  return Math.round(((originalPrice - currentPrice) / originalPrice) * 100);
};

// Calculate discounted price
export const calculateDiscountedPrice = (price, discountPercentage) => {
  if (!discountPercentage || discountPercentage <= 0) return price;
  return price - (price * (discountPercentage / 100));
};

// Generate unique order number
export const generateOrderNumber = () => {
  const timestamp = Date.now();
  const random = Math.floor(Math.random() * 1000);
  return `ORD-${timestamp}-${random}`;
};

// Generate unique referral code
export const generateReferralCode = (userName) => {
  const cleanName = userName.replace(/\s+/g, '').toUpperCase().slice(0, 4);
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${cleanName}${random}`;
};

// Calculate time remaining for countdown
// «Aksiyalar» stores the end as Tashkent wall clock without a zone
// ("YYYY-MM-DD HH:MM:SS"); read it as +05:00 so every device counts down to
// the same moment (a bare "YYYY-MM-DD HH:MM:SS" was device-local time and
// Invalid Date — shown as NaN — in older iOS WebViews).
export const parseSaleEnd = (endDate) => {
  if (endDate instanceof Date) return endDate.getTime();
  const v = String(endDate ?? '').trim();
  const m = v.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?$/);
  return m ? new Date(`${m[1]}T${m[2]}${m[3] || ':00'}+05:00`).getTime() : new Date(v).getTime();
};

export const calculateTimeRemaining = (endDate, nowMs = Date.now()) => {
  const difference = parseSaleEnd(endDate) - nowMs;

  // a missing / unreadable date counts as ended (never «NaN»)
  if (!Number.isFinite(difference) || difference <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
  }

  return {
    days: Math.floor(difference / (1000 * 60 * 60 * 24)),
    hours: Math.floor((difference % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)),
    minutes: Math.floor((difference % (1000 * 60 * 60)) / (1000 * 60)),
    seconds: Math.floor((difference % (1000 * 60)) / 1000),
    expired: false
  };
};

// Format date to readable string → "DD.MM.YYYY"
// (built manually: the 'uz-UZ' locale renders short months as "M04", which is unreadable)
export const formatDate = (dateString) => {
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return '';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${date.getFullYear()}`;
};

// Calculate bonus points earned based on configured percentage
// Bonus points = percentage of order total (e.g., 10% of 50,000 = 5,000 bonus points)
export const calculateBonusPoints = (amount) => {
  // Get configured bonus percentage from localStorage
  const bonusConfig = JSON.parse(safeLocalStorage.getItem('bonusConfig') || '{"purchaseBonus": 1}');
  const bonusPercentage = bonusConfig.purchaseBonus || 1;

  // Calculate bonus as percentage of order total
  // Example: 50,000 UZS order with 10% bonus = 5,000 bonus points
  const bonusPoints = Math.round((amount * bonusPercentage) / 100);

  console.log(`💰 Bonus calculation: ${amount} UZS × ${bonusPercentage}% = ${bonusPoints} bonus points`);

  return bonusPoints;
};

// Calculate max bonus points that can be used (20% of order)
export const calculateMaxBonusUsage = (orderTotal) => {
  // Get configured point value from localStorage
  // Default: 1 point = 1 UZS (so 100 points = 100 UZS discount)
  const bonusConfig = JSON.parse(safeLocalStorage.getItem('bonusConfig') || '{"pointValue": 1}');
  const pointValue = bonusConfig.pointValue || 1;

  const maxDiscount = orderTotal * 0.2; // 20% of order
  return Math.floor(maxDiscount / pointValue); // Convert currency to points
};

// Convert bonus points to currency value
export const bonusPointsToDollars = (points) => {
  // Get configured point value from localStorage
  // Default: 1 point = 1 UZS (so 100 points = 100 UZS discount)
  const bonusConfig = JSON.parse(safeLocalStorage.getItem('bonusConfig') || '{"pointValue": 1}');
  const pointValue = bonusConfig.pointValue || 1;

  return points * pointValue;
};

// Save to localStorage
export const saveToLocalStorage = (key, data) => {
  try {
    safeLocalStorage.setItem(key, JSON.stringify(data));
  } catch (error) {
    console.error('Error saving to localStorage:', error);
  }
};

// Load from localStorage
export const loadFromLocalStorage = (key, defaultValue = null) => {
  try {
    const item = safeLocalStorage.getItem(key);
    if (item === null || item === undefined || item === '') {
      return defaultValue;
    }

    try {
      return JSON.parse(item);
    } catch {
      // Value was stored without JSON.stringify, return as-is
      return item;
    }
  } catch (error) {
    console.error('Error loading from localStorage:', error);
    return defaultValue;
  }
};

// Remove from localStorage
export const removeFromLocalStorage = (key) => {
  try {
    safeLocalStorage.removeItem(key);
  } catch (error) {
    console.error('Error removing from localStorage:', error);
  }
};

// Validate email
export const validateEmail = (email) => {
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(email);
};

// Validate phone number
export const validatePhone = (phone) => {
  const re = /^\+?[\d\s\-()]+$/;
  return re.test(phone) && phone.replace(/\D/g, '').length >= 10;
};

// Get status badge color
export const getStatusColor = (status) => {
  const colors = {
    pending: 'bg-warning text-white',
    approved: 'bg-success text-white',
    rejected: 'bg-error text-white',
    shipped: 'bg-accent text-white',
    delivered: 'bg-primary text-white',
    refunded: 'bg-gray-600 text-white',
    return_pending: 'bg-gray-600 text-white'
  };
  return colors[status.toLowerCase()] || 'bg-gray-500 text-white';
};

// Cart items that are still purchasable — product either unknown (not yet
// resolvable) or not hidden. Keeps the header cart badge in sync with CartPage,
// which excludes hidden products. Before products load, returns all items.
// A cart line is on sale when its product is in the loaded catalog and not
// hidden. The catalog customers receive no longer contains hidden products at
// all (get_essential_data / RLS), so "missing" means hidden or deleted.
// Until the catalog has loaded every line counts as on sale.
const isOnSale = (item, products) => {
  const liveProduct = products.find(p => p.id === item.id);
  if (!liveProduct || liveProduct.visible === false) return false;
  // A variant line whose variant no longer exists (removed; or, for old lines
  // without variantId, renamed) cannot be ordered either
  const wantsVariant = !!item.variantId || !!(item.selectedColor && item.selectedSize);
  if (wantsVariant && Array.isArray(liveProduct.variants) && liveProduct.variants.length > 0) {
    return !!findCartVariant(liveProduct.variants, item);
  }
  if (item.variantId) return false;  // an id on a product without variants
  return true;
};

export const getVisibleCartItems = (cartItems = [], products = []) => {
  if (!products.length) return cartItems;
  return cartItems.filter(item => isOnSale(item, products));
};

// Lines that can no longer be ordered (hidden or deleted after being added).
// The server refuses them anyway (/api/orders -> PRODUCT_UNAVAILABLE).
export const getUnavailableCartItems = (cartItems = [], products = []) => {
  if (!products.length) return [];
  return cartItems.filter(item => !isOnSale(item, products));
};

// Favorite product IDs whose product still exists AND is visible — matches what
// FavoritesPage displays, so the favorites badge never over-counts hidden/removed
// products. Returns [] until products have loaded.
export const getVisibleFavorites = (favorites = [], products = []) => {
  if (!favorites?.length || !products?.length) return [];
  return favorites.filter(id => products.some(p => p.id === id && p.visible !== false));
};

// Human-readable Uzbek label for an order status
export const getStatusLabel = (status) => {
  const labels = {
    pending: 'Kutilmoqda',
    approved: 'Tasdiqlangan',
    rejected: 'Rad etilgan',
    shipped: 'Jo\'natilgan',
    delivered: 'Yetkazilgan',
    completed: 'Bajarilgan',
    // Payme refund of a paid order (add-payme-refund.sql)
    refunded: 'Qaytarilgan',
    return_pending: 'Qaytarish kutilmoqda'
  };
  return labels[String(status).toLowerCase()] || status;
};

// Debounce function for search
export const debounce = (func, wait) => {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
};

// Copy to clipboard
export const copyToClipboard = async (text) => {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    } else {
      // Fallback for older browsers
      const textArea = document.createElement('textarea');
      textArea.value = text;
      textArea.style.position = 'fixed';
      textArea.style.left = '-999999px';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      try {
        document.execCommand('copy');
        textArea.remove();
        return true;
      } catch (error) {
        console.error('Fallback copy failed:', error);
        textArea.remove();
        return false;
      }
    }
  } catch (error) {
    console.error('Failed to copy:', error);
    return false;
  }
};

// Truncate text
export const truncateText = (text, maxLength) => {
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength) + '...';
};

// Map Uzbek color names to hex values for swatch display
const COLOR_MAP = {
  'oq': '#FFFFFF', 'qora': '#000000', "ko'k": '#2563EB',
  'qizil': '#EF4444', 'yashil': '#10B981', 'sariq': '#F59E0B',
  'pushti': '#EC4899', 'kulrang': '#6B7280', 'jigarrang': '#92400E',
  'havorang': '#38BDF8', 'binafsha': '#8B5CF6', 'oltin': '#D4A843',
  'kumush': '#C0C0C0', 'moviy': '#3B82F6', "to'q ko'k": '#1E3A5F',
  'qo\'ng\'ir': '#A0522D', 'karamel': '#C68E5B', 'beige': '#F5F5DC',
  'white': '#FFFFFF', 'black': '#000000', 'red': '#EF4444',
  'blue': '#2563EB', 'green': '#10B981', 'yellow': '#F59E0B',
  'pink': '#EC4899', 'gray': '#6B7280', 'grey': '#6B7280',
  'brown': '#92400E', 'purple': '#8B5CF6', 'orange': '#F97316',
};

export const getColorHex = (colorName) =>
  COLOR_MAP[colorName?.toLowerCase()?.trim()] || '#D1D5DB';
