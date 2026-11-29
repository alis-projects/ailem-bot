import { userExportRows, ordersByUser, usersToCSV, usersSheet, tashkentDay } from './userStats';
import { reviewExportRows, reviewsSheet, reviewsToCSV } from './reviewExport';
import { buildXlsx, XLSX_MIME } from './xlsx';
/**
 * CSV Export Utilities
 * Handles conversion of data to CSV format and file download
 */

/**
 * Escape CSV field value
 * @param {any} value - Value to escape
 * @returns {string} Escaped value
 */
const escapeCSVField = (value) => {
  // Handle null/undefined as empty quoted string
  if (value === null || value === undefined || value === '') {
    return '""';
  }
  
  let stringValue = String(value);
  
  // Replace all types of line breaks with space
  stringValue = stringValue.replace(/\r\n|\r|\n/g, ' ');
  
  // Replace multiple spaces with single space
  stringValue = stringValue.replace(/\s+/g, ' ').trim();
  
  // If after trimming it's empty, return empty quoted string
  if (stringValue === '') {
    return '""';
  }
  
  // Always wrap in quotes and escape existing quotes for safety
  return `"${stringValue.replace(/"/g, '""')}"`;
};

/**
 * Convert array of objects to CSV string
 * @param {Array} data - Array of objects
 * @param {Array} columns - Array of column definitions {key, label}
 * @returns {string} CSV string
 */
export const arrayToCSV = (data, columns) => {
  // Use semicolon as delimiter for better Excel compatibility
  const delimiter = ';';
  
  if (!data || data.length === 0) {
    return columns.map(col => escapeCSVField(col.label)).join(delimiter);
  }

  // Header row
  const header = columns.map(col => escapeCSVField(col.label)).join(delimiter);
  
  // Data rows
  const rows = data.map(item => {
    return columns.map(col => {
      let value = item[col.key];
      
      // Handle nested values (e.g., 'user.name')
      if (col.key.includes('.')) {
        const keys = col.key.split('.');
        value = keys.reduce((obj, key) => obj?.[key], item);
      }
      
      // Apply formatter if provided
      if (col.formatter && value !== null && value !== undefined) {
        value = col.formatter(value, item);
      }
      
      return escapeCSVField(value);
    }).join(delimiter);
  });
  
  return [header, ...rows].join('\r\n');
};

/**
 * Download CSV file
 * @param {string} csvContent - CSV content string
 * @param {string} filename - Filename without extension
 */
export const downloadCSV = (csvContent, filename) => {
  // Add BOM (Byte Order Mark) for UTF-8 to ensure Excel compatibility
  const BOM = '\uFEFF';
  const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');

  if (link.download !== undefined) {
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `${filename}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
};

/**
 * Export orders to CSV
 * @param {Array} orders - Array of order objects
 * @param {string} filename - Optional filename
 */
export const exportOrders = (orders, filename = 'orders') => {
  const columns = [
    { key: 'id', label: 'Order ID' },
    { key: 'createdAt', label: 'Date', formatter: (date) => date ? new Date(date).toISOString().replace('T', ' ').substring(0, 19) : '' },
    { key: 'status', label: 'Status' },
    { key: 'userName', label: 'Customer Name' },
    { key: 'userPhone', label: 'Customer Phone' },
    { key: 'items', label: 'Items Count', formatter: (items) => items?.length || 0 },
    { key: 'subtotal', label: 'Subtotal', formatter: (val) => val || 0 },
    { key: 'deliveryFee', label: 'Delivery Fee', formatter: (val) => val || 0 },
    { key: 'bonusDiscount', label: 'Bonus Used', formatter: (val) => val || 0 },
    { key: 'total', label: 'Total', formatter: (val) => val || 0 },
    // Delivery Information
    { key: 'deliveryMethod', label: 'Delivery Method', formatter: (_, order) => order.deliveryInfo?.method || order.deliveryMethod || '' },
    { key: 'courier', label: 'Courier Service', formatter: (_, order) => order.courier || order.courierName || '' },
    // Recipient Information
    { key: 'recipientName', label: 'Recipient Name', formatter: (_, order) => order.deliveryInfo?.fullName || order.deliveryInfo?.recipientName || order.recipientName || '' },
    { key: 'recipientPhone', label: 'Recipient Phone', formatter: (_, order) => order.deliveryInfo?.phone || order.deliveryInfo?.recipientPhone || order.recipientPhone || '' },
    // Address Information (Home Delivery)
    { key: 'region', label: 'Region/State', formatter: (_, order) => order.deliveryInfo?.state || order.state || '' },
    { key: 'city', label: 'City', formatter: (_, order) => order.deliveryInfo?.city || order.city || '' },
    { key: 'address', label: 'Full Address', formatter: (_, order) => order.deliveryInfo?.address || order.address || '' },
    // Pickup Point Information (Courier Pickup)
    { key: 'pickupPointAddress', label: 'Pickup Point Address', formatter: (_, order) => order.deliveryInfo?.pickupPoint?.address || '' },
    { key: 'pickupPointCity', label: 'Pickup Point City', formatter: (_, order) => order.deliveryInfo?.pickupPoint?.city || '' },
    { key: 'pickupPointState', label: 'Pickup Point State', formatter: (_, order) => order.deliveryInfo?.pickupPoint?.state || '' }
  ];
  
  const csv = arrayToCSV(orders, columns);
  downloadCSV(csv, `${filename}_${new Date().toISOString().split('T')[0]}`);
};

/**
 * Export products to CSV
 * @param {Array} products - Array of product objects
 * @param {string} filename - Optional filename
 */
export const exportProducts = (products, filename = 'products') => {
  const columns = [
    { key: 'id', label: 'ID' },
    { key: 'name', label: 'Name' },
    { key: 'category', label: 'Category' },
    { key: 'price', label: 'Price', formatter: (val) => val || 0 },
    { key: 'originalPrice', label: 'Original Price', formatter: (val) => val || '' },
    { key: 'stock', label: 'Stock' },
    { key: 'material', label: 'Material' },
    { key: 'weight', label: 'Weight (kg)' },
    { key: 'badge', label: 'Badge' },
    { key: 'colors', label: 'Colors', formatter: (colors) => colors?.join('; ') || '' },
    { key: 'sizes', label: 'Sizes', formatter: (sizes) => sizes?.join('; ') || '' },
    { key: 'tags', label: 'Tags', formatter: (tags) => tags?.join('; ') || '' },
    { key: 'rating', label: 'Rating' },
    { key: 'reviewCount', label: 'Reviews' },
    { key: 'createdAt', label: 'Created', formatter: (date) => date ? new Date(date).toISOString().split('T')[0] : '' }
  ];
  
  const csv = arrayToCSV(products, columns);
  downloadCSV(csv, `${filename}_${new Date().toISOString().split('T')[0]}`);
};

// today's date in Tashkent, YYYY-MM-DD (for file names)
function tashkentToday() {
  const t = tashkentDay(new Date());
  return `${t.y}-${String(t.m).padStart(2, '0')}-${String(t.d).padStart(2, '0')}`;
}

function downloadBlob(blob, filename) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Export users.
 *   format 'xlsx' (default) — for Excel: names, phones, IDs, codes are text
 *     cells kept exactly as stored (+998…, leading zeros); counts and bonus
 *     are numbers; the join date is a date. No formulas in the file.
 *   format 'csv' — for import into other systems: RFC 4180, comma, UTF-8,
 *     values as stored (see userStats.usersToCSV).
 * Order count and order phones come from the linked orders.
 * @param {Array} users
 * @param {{ orders?: Array, filename?: string, format?: 'xlsx' | 'csv' }} options
 */
export const exportUsers = (users, { orders = [], filename = 'users', format = 'xlsx' } = {}) => {
  const rows = userExportRows(users, ordersByUser(orders));
  const name = `${filename}_${new Date().toISOString().split('T')[0]}`;
  if (format === 'csv') {
    downloadBlob(new Blob([usersToCSV(rows)], { type: 'text/csv;charset=utf-8' }), `${name}.csv`);
    return;
  }
  downloadBlob(new Blob([buildXlsx(usersSheet(rows))], { type: XLSX_MIME }), `${name}.xlsx`);
};

/**
 * Export order items detail to CSV
 * @param {Array} orders - Array of order objects
 * @param {string} filename - Optional filename
 */
export const exportOrderItems = (orders, filename = 'order_items') => {
  // Flatten order items into individual rows
  const flattenedItems = [];
  
  orders.forEach(order => {
    if (order.items && order.items.length > 0) {
      order.items.forEach(item => {
        flattenedItems.push({
          orderId: order.id,
          orderDate: order.createdAt,
          orderStatus: order.status,
          customerName: order.userName,
          productName: item.name,
          variant: item.selectedColor && item.selectedSize 
            ? `${item.selectedColor} - ${item.selectedSize}` 
            : '',
          quantity: item.quantity,
          unitPrice: item.price,
          totalPrice: item.price * item.quantity
        });
      });
    }
  });
  
  const columns = [
    { key: 'orderId', label: 'Order ID' },
    { key: 'orderDate', label: 'Order Date', formatter: (date) => date ? new Date(date).toISOString().replace('T', ' ').substring(0, 19) : '' },
    { key: 'orderStatus', label: 'Status' },
    { key: 'customerName', label: 'Customer' },
    { key: 'productName', label: 'Product' },
    { key: 'variant', label: 'Variant' },
    { key: 'quantity', label: 'Quantity' },
    { key: 'unitPrice', label: 'Unit Price' },
    { key: 'totalPrice', label: 'Total Price' }
  ];
  
  const csv = arrayToCSV(flattenedItems, columns);
  downloadCSV(csv, `${filename}_${new Date().toISOString().split('T')[0]}`);
};

/**
 * Export reviews («Sharhlar»).
 *   format 'xlsx' (default) — for Excel: review text, names and IDs are text
 *     cells kept exactly as written (spaces, line breaks); rating and photo
 *     count are numbers; the date is in Tashkent time. No formulas.
 *   format 'csv' — for import into other systems: RFC 4180, comma, UTF-8,
 *     values as written, formula-looking text prefixed with '.
 * The order number comes from the orders the admin panel has loaded.
 * @param {Array} reviews
 * @param {{ orders?: Array, filename?: string, format?: 'xlsx' | 'csv' }} options
 */
export const exportReviews = (reviews, { orders = [], filename = 'reviews', format = 'xlsx' } = {}) => {
  const rows = reviewExportRows(reviews, orders);
  const name = `${filename}_${tashkentToday()}`;
  if (format === 'csv') {
    downloadBlob(new Blob([reviewsToCSV(rows)], { type: 'text/csv;charset=utf-8' }), `${name}.csv`);
    return;
  }
  downloadBlob(new Blob([buildXlsx(reviewsSheet(rows))], { type: XLSX_MIME }), `${name}.xlsx`);
};
