/**
 * Analytics utility functions for calculating business metrics.
 *
 * Days, weeks (Monday first) and months are Tashkent calendar periods
 * (UTC+5, no daylight saving), whatever the admin's computer clock zone is.
 * Revenue counts orders the shop has (approved, shipped, delivered and POS
 * «completed»); refunded / rejected / pending never count.
 */
import { getTotalVariantStock } from './variants';

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
export const REVENUE_STATUSES = ['approved', 'shipped', 'delivered', 'completed'];

// the instant a Tashkent calendar day starts (y, m 0-based, d may overflow)
const tashkentStart = (y, m, d) => new Date(Date.UTC(y, m, d) - TASHKENT_OFFSET_MS);
// Tashkent calendar date of an instant
const tashkentParts = (date) => {
  const t = new Date(date.getTime() + TASHKENT_OFFSET_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), wd: (t.getUTCDay() + 6) % 7 }; // wd: Monday = 0
};
export function tashkentPeriods(now = new Date()) {
  const { y, m, d, wd } = tashkentParts(now);
  return {
    today: tashkentStart(y, m, d),
    week: tashkentStart(y, m, d - wd),
    month: tashkentStart(y, m, 1),
    lastMonth: tashkentStart(y, m - 1, 1)
  };
}
const orderTime = (order) => new Date(order.createdAt || order.created_at || order.date);

// stock of a product: its variants' total when it has variants (the form
// keeps products.stock at 0 for them), else products.stock
export const productStock = (p) => (Array.isArray(p?.variants) && p.variants.length > 0
  ? getTotalVariantStock(p.variants)
  : (Number(p?.stock) || 0));

/**
 * Calculate sales analytics from orders
 * @param {Array} orders - Array of all orders
 * @param {Array} users - Array of all users
 * @param {Array} products - Array of all products
 * @returns {Object} Analytics data
 */
export const calculateAnalytics = (orders = [], users = [], products = [], { now = new Date(), lowStockThreshold = 10 } = {}) => {
  // Filter out demo/test orders if needed
  // POS sales have no userId — they are real orders too
  const realOrders = orders.filter(order => !String(order.userId || '').startsWith('demo-'));

  // Total revenue (only approved, shipped, delivered orders)
  const completedOrders = realOrders.filter(order => REVENUE_STATUSES.includes(order.status));

  const totalRevenue = completedOrders.reduce((sum, order) => sum + (order.total || 0), 0);

  // Pending orders (orders waiting for approval)
  const pendingOrders = realOrders.filter(order => order.status === 'pending');
  const pendingRevenue = pendingOrders.reduce((sum, order) => sum + (order.total || 0), 0);

  // Average order value
  const avgOrderValue = completedOrders.length > 0
    ? totalRevenue / completedOrders.length
    : 0;

  // Total customers (unique users who placed orders)
  const uniqueCustomers = new Set(
    realOrders.map(order => order.userId).filter(Boolean)
  ).size;

  // Orders by status
  const ordersByStatus = {
    pending: realOrders.filter(o => o.status === 'pending').length,
    approved: realOrders.filter(o => o.status === 'approved').length,
    shipped: realOrders.filter(o => o.status === 'shipped').length,
    delivered: realOrders.filter(o => o.status === 'delivered').length,
    rejected: realOrders.filter(o => o.status === 'rejected').length,
  };

  // Revenue by time period (Tashkent calendar)
  const { today, week: thisWeekStart, month: thisMonthStart, lastMonth: lastMonthStart } = tashkentPeriods(now);
  const todayOrders = completedOrders.filter(order => orderTime(order) >= today);
  const weekOrders = completedOrders.filter(order => orderTime(order) >= thisWeekStart);
  const monthOrders = completedOrders.filter(order => orderTime(order) >= thisMonthStart);

  const todayRevenue = todayOrders.reduce((sum, order) => sum + (order.total || 0), 0);
  const weekRevenue = weekOrders.reduce((sum, order) => sum + (order.total || 0), 0);
  const monthRevenue = monthOrders.reduce((sum, order) => sum + (order.total || 0), 0);

  // Top selling products with variant tracking
  const productSales = {};
  const variantSales = {};
  
  completedOrders.forEach(order => {
    order.items?.forEach(item => {
      const productKey = item.productId || item.id;
      
      // Track by product
      if (!productSales[productKey]) {
        // Try to get product name from item first, then lookup in products array
        let productName = item.productName || item.name;
        if (!productName || productName === productKey) {
          const product = products.find(p => p.id === productKey);
          productName = product?.name || "Noma'lum mahsulot";
        }

        productSales[productKey] = {
          productId: productKey,
          name: productName,
          quantity: 0,
          revenue: 0,
          variants: {}
        };
      }
      productSales[productKey].quantity += item.quantity || 1;
      productSales[productKey].revenue += (item.price || 0) * (item.quantity || 1);
      
      // Track by variant if color and size exist
      const hasVariant = item.color && item.size;
      if (hasVariant) {
        const variantKey = `${productKey}:${item.color}:${item.size}`;
        
        if (!variantSales[variantKey]) {
          variantSales[variantKey] = {
            productId: productKey,
            productName: productSales[productKey].name,
            color: item.color,
            size: item.size,
            quantity: 0,
            revenue: 0
          };
        }
        
        variantSales[variantKey].quantity += item.quantity || 1;
        variantSales[variantKey].revenue += (item.price || 0) * (item.quantity || 1);
        
        // Also track variants within the product
        const variantLabel = `${item.color} • ${item.size}`;
        if (!productSales[productKey].variants[variantLabel]) {
          productSales[productKey].variants[variantLabel] = {
            color: item.color,
            size: item.size,
            quantity: 0,
            revenue: 0
          };
        }
        productSales[productKey].variants[variantLabel].quantity += item.quantity || 1;
        productSales[productKey].variants[variantLabel].revenue += (item.price || 0) * (item.quantity || 1);
      }
    });
  });

  const topProducts = Object.values(productSales)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)
    .map(product => ({
      ...product,
      variants: Object.entries(product.variants)
        .map(([label, data]) => ({ label, ...data }))
        .sort((a, b) => b.quantity - a.quantity) // Sort variants by quantity sold
    }));
    
  const topVariants = Object.values(variantSales)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10);

  // Recent orders (last 10)
  const recentOrders = [...realOrders]
    .sort((a, b) => new Date(b.created_at || b.date) - new Date(a.created_at || a.date))
    .slice(0, 10);

  // Customer metrics
  const totalUsers = users.filter(u => !String(u.id).startsWith('demo-')).length;
  const usersWithOrders = uniqueCustomers;
  const conversionRate = totalUsers > 0 ? (usersWithOrders / totalUsers) * 100 : 0;

  // Referral metrics
  const totalReferrals = users.reduce((sum, user) => sum + (user.referrals || 0), 0);
  const usersWithReferrals = users.filter(u => (u.referrals || 0) > 0).length;

  // Product metrics
  const totalProducts = products.length;
  // variant products by their variants' stock; «kam qoldi» excludes «tugagan»
  const lowStockProducts = products.filter(p => { const s = productStock(p); return s > 0 && s <= lowStockThreshold; });
  const outOfStockProducts = products.filter(p => productStock(p) <= 0);

  // Growth: this month so far vs the WHOLE previous month (its last day was
  // left out before: the range ended at 00:00 of that day)
  const lastMonthOrders = completedOrders.filter(order => {
    const t = orderTime(order);
    return t >= lastMonthStart && t < thisMonthStart;
  });

  const lastMonthRevenue = lastMonthOrders.reduce((sum, order) => sum + (order.total || 0), 0);
  const revenueGrowth = lastMonthRevenue > 0
    ? ((monthRevenue - lastMonthRevenue) / lastMonthRevenue) * 100
    : monthRevenue > 0 ? 100 : 0;

  return {
    // Revenue metrics
    totalRevenue,
    pendingRevenue,
    avgOrderValue,
    todayRevenue,
    weekRevenue,
    monthRevenue,
    revenueGrowth,

    // Order metrics
    totalOrders: completedOrders.length,
    pendingOrdersCount: pendingOrders.length,
    todayOrdersCount: todayOrders.length,
    weekOrdersCount: weekOrders.length,
    monthOrdersCount: monthOrders.length,
    ordersByStatus,
    recentOrders,

    // Customer metrics
    totalCustomers: uniqueCustomers,
    totalUsers,
    conversionRate,

    // Referral metrics
    totalReferrals,
    usersWithReferrals,

    // Product metrics
    totalProducts,
    lowStockProducts: lowStockProducts.length,
    lowStockThreshold,
    outOfStockProducts: outOfStockProducts.length,
    topProducts,
    topVariants,

    // Low stock items (for alerts)
    lowStockItems: lowStockProducts.slice(0, 5),
  };
};

/**
 * Get revenue data for chart (last 7 days)
 * @param {Array} orders - Array of all orders
 * @returns {Array} Array of {date, revenue} objects
 */
export const getRevenueChartData = (orders = [], { now = new Date() } = {}) => {
  const completedOrders = orders.filter(order =>
    REVENUE_STATUSES.includes(order.status) &&
    !String(order.userId || '').startsWith('demo-')
  );
  const { y, m, d } = tashkentParts(now);
  const last7Days = [];
  for (let i = 6; i >= 0; i--) {
    const start = tashkentStart(y, m, d - i);
    const end = tashkentStart(y, m, d - i + 1);
    const dayOrders = completedOrders.filter(order => {
      const t = orderTime(order);
      return t >= start && t < end;
    });
    const revenue = dayOrders.reduce((sum, order) => sum + (order.total || 0), 0);
    const p = tashkentParts(start);
    last7Days.push({
      // "DD.MM" — the 'uz-UZ' short month renders as "M07", which is unreadable
      date: `${String(p.d).padStart(2, '0')}.${String(p.m + 1).padStart(2, '0')}`,
      revenue,
      orders: dayOrders.length,
    });
  }
  return last7Days;
};

/**
 * Format currency for display in UZS
 * @param {number} amount - Amount in UZS
 * @returns {string} Formatted currency string
 */
export const formatCurrency = (amount) => {
  return `${Math.round(amount).toLocaleString('uz-UZ')} so'm`;
};

/**
 * Format percentage for display
 * @param {number} percentage - Percentage value
 * @returns {string} Formatted percentage string
 */
export const formatPercentage = (percentage) => {
  const sign = percentage > 0 ? '+' : '';
  return `${sign}${percentage.toFixed(1)}%`;
};
