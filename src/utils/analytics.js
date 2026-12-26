/**
 * Analytics utility functions for calculating business metrics.
 *
 * Days, weeks (Monday first) and months are Tashkent calendar periods
 * (UTC+5, no daylight saving), whatever the admin's computer clock zone is.
 * Revenue follows recorded payment/approval and refund events.
 */
import { DEFAULT_LOW_STOCK_THRESHOLD, inventoryStatus } from './inventory';
import { paymentInfo } from './orderCard';

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const PAID_STATUSES = new Set(['approved', 'shipped', 'delivered', 'completed', 'return_pending', 'refunded']);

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
const rowId = (order) => order.dbId || order.id;
const amount = (value) => Math.max(0, Number(value) || 0);

function timestamp(value) {
  if (value == null || value === '' || Number(value) === 0) return null;
  const time = new Date(/^\d+$/.test(String(value)) ? Number(value) : value).getTime();
  return Number.isFinite(time) ? time : null;
}

function paymentActivity(orders, approvals, bonusHistory) {
  const approvedAt = new Map();
  for (const event of approvals) {
    const at = timestamp(event.at);
    if (at != null && (!approvedAt.has(event.order_id) || at < approvedAt.get(event.order_id))) {
      approvedAt.set(event.order_id, at);
    }
  }
  const payments = [];
  const refunds = [];
  const bonuses = [];
  const ordersById = new Map();
  let missingPaymentDates = 0;
  for (const order of orders) {
    const id = rowId(order);
    if (id) ordersById.set(id, order);
    if (!PAID_STATUSES.has(order.status)) continue;

    const providerPayment = paymentInfo(order);
    const confirmedAt = providerPayment.paidBy === 'Click' && Number(order.click_error ?? 0) !== 0
      ? null : providerPayment.paidAt;
    const cashSale = order.status === 'completed' && (order.paymentMethod || order.payment_method) === 'cash';
    const paidAt = confirmedAt ?? timestamp(order.fulfilled_at) ?? approvedAt.get(id)
      ?? (cashSale ? timestamp(order.createdAt || order.created_at) : null);
    const total = amount(order.total);
    if (paidAt == null) {
      missingPaymentDates++;
    } else {
      const shipping = order.shipping_payment_type === 'postpaid' ? 0 : Math.min(amount(order.deliveryFee ?? order.delivery_fee), total);
      payments.push({ order, at: paidAt, goods: total - shipping, shipping });
    }

    const refundedAt = timestamp(order.refundedAt || order.refunded_at)
      ?? (Number(order.payme_state) === -2 ? timestamp(order.payme_cancel_time) : null);
    if (refundedAt != null) refunds.push({ at: refundedAt, amount: total });
  }
  const paidAtByOrder = new Map(payments.map(({ order, at }) => [rowId(order), at]));
  for (const entry of bonusHistory) {
    const order = ordersById.get(entry.order_id);
    if (!order) continue;
    if (entry.kind === 'earned') {
      const at = timestamp(entry.created_at);
      if (at != null) bonuses.push({ at, earned: amount(entry.amount) });
    } else if (entry.kind === 'bonus_reserved' && (order.bonus_reservation === 'spent' || amount(order.approval_bonus_deducted) > 0 || amount(order.refund?.bonus_returned) > 0)) {
      const at = paidAtByOrder.get(entry.order_id);
      if (at != null) bonuses.push({ at, spent: amount(entry.amount) });
    }
  }
  return { payments, refunds, bonuses, missingPaymentDates };
}

function activityForPeriod({ payments, refunds, bonuses }, from = -Infinity, until = Infinity) {
  const inPeriod = ({ at }) => at >= from && at < until;
  const paidOrders = payments.filter(inPeriod);
  const totals = {
    goods: paidOrders.reduce((sum, row) => sum + row.goods, 0),
    shipping: paidOrders.reduce((sum, row) => sum + row.shipping, 0),
    refunds: refunds.filter(inPeriod).reduce((sum, row) => sum + row.amount, 0),
    spent: 0,
    earned: 0,
    orders: paidOrders.length
  };
  for (const entry of bonuses.filter(inPeriod)) {
    totals.spent += entry.spent ?? 0;
    totals.earned += entry.earned ?? 0;
  }
  return { ...totals, revenue: totals.goods + totals.shipping - totals.refunds };
}

/**
 * Calculate sales analytics from orders
 * @param {Array} orders - Array of all orders
 * @param {Array} users - Array of all users
 * @param {Array} products - Array of all products
 * @returns {Object} Analytics data
 */
export const calculateAnalytics = (orders = [], users = [], products = [], {
  now = new Date(), lowStockThreshold = DEFAULT_LOW_STOCK_THRESHOLD, approvals = [], bonusHistory = []
} = {}) => {
  const realOrders = orders.filter(order => !String(order.userId || '').startsWith('demo-'));
  const activity = paymentActivity(realOrders, approvals, bonusHistory);
  const completedOrders = activity.payments.map(({ order }) => order);
  const allTime = activityForPeriod(activity, -Infinity, now.getTime() + 1);

  const pendingOrders = realOrders.filter(order => order.status === 'pending');
  const pendingRevenue = pendingOrders.reduce((sum, order) => sum + amount(order.total), 0);
  const avgOrderValue = allTime.orders > 0 ? (allTime.goods + allTime.shipping) / allTime.orders : 0;
  const customerId = (order) => order.userId && !String(order.userId).startsWith('guest-') ? order.userId : null;
  const uniqueCustomers = new Set(realOrders.map(customerId).filter(Boolean)).size;
  const paidCustomers = new Set(realOrders.filter(order => PAID_STATUSES.has(order.status)).map(customerId).filter(Boolean)).size;

  // Orders by status
  const ordersByStatus = {
    pending: realOrders.filter(o => o.status === 'pending').length,
    approved: realOrders.filter(o => o.status === 'approved').length,
    shipped: realOrders.filter(o => o.status === 'shipped').length,
    delivered: realOrders.filter(o => o.status === 'delivered').length,
    rejected: realOrders.filter(o => o.status === 'rejected').length,
  };

  const { today, week, month, lastMonth } = tashkentPeriods(now);
  const end = now.getTime() + 1;
  const todayTotals = activityForPeriod(activity, today, end);
  const weekTotals = activityForPeriod(activity, week, end);
  const monthTotals = activityForPeriod(activity, month, end);
  const lastMonthTotals = activityForPeriod(activity, lastMonth, month);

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
    .sort((a, b) => orderTime(b) - orderTime(a))
    .slice(0, 10);

  // Customer metrics
  const totalUsers = users.filter(u => !String(u.id).startsWith('demo-')).length;
  const conversionRate = uniqueCustomers > 0 ? (paidCustomers / uniqueCustomers) * 100 : 0;

  // Referral metrics
  const totalReferrals = users.reduce((sum, user) => sum + (user.referrals || 0), 0);
  const usersWithReferrals = users.filter(u => (u.referrals || 0) > 0).length;

  // Product metrics
  const totalProducts = products.length;
  const { lowStock: lowStockProducts, outOfStock: outOfStockProducts } = inventoryStatus(products, lowStockThreshold);

  const revenueGrowth = lastMonthTotals.revenue !== 0
    ? ((monthTotals.revenue - lastMonthTotals.revenue) / Math.abs(lastMonthTotals.revenue)) * 100
    : monthTotals.revenue > 0 ? 100 : 0;

  return {
    // Revenue metrics
    totalRevenue: allTime.revenue,
    pendingRevenue,
    avgOrderValue,
    todayRevenue: todayTotals.revenue,
    weekRevenue: weekTotals.revenue,
    monthRevenue: monthTotals.revenue,
    monthTotals,
    lastMonthRevenue: lastMonthTotals.revenue,
    missingPaymentDates: activity.missingPaymentDates,
    chartData: revenueChart(activity, now),
    revenueGrowth,

    // Order metrics
    totalOrders: allTime.orders,
    pendingOrdersCount: pendingOrders.length,
    todayOrdersCount: todayTotals.orders,
    weekOrdersCount: weekTotals.orders,
    monthOrdersCount: monthTotals.orders,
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

function revenueChart(activity, now) {
  const { y, m, d } = tashkentParts(now);
  const last7Days = [];
  for (let i = 6; i >= 0; i--) {
    const start = tashkentStart(y, m, d - i);
    const end = Math.min(tashkentStart(y, m, d - i + 1).getTime(), now.getTime() + 1);
    const { revenue, orders } = activityForPeriod(activity, start, end);
    const p = tashkentParts(start);
    last7Days.push({
      date: `${String(p.d).padStart(2, '0')}.${String(p.m + 1).padStart(2, '0')}`,
      revenue, orders
    });
  }
  return last7Days;
}
