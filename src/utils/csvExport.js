import { userExportRows, ordersByUser, usersToCSV, usersSheet, tashkentDay } from './userStats';
import { reviewExportRows, reviewsSheet, reviewsToCSV } from './reviewExport';
import { buildXlsx, XLSX_MIME } from './xlsx';
import {
  ORDER_EXPORT_COLUMNS, orderExportRows, ORDER_ITEM_EXPORT_COLUMNS, orderItemExportRows,
  PRODUCT_EXPORT_COLUMNS, productExportRows, WALKIN_EXPORT_COLUMNS, walkInExportRows, sheetOf, csvOf
} from './adminExports';
/**
 * Admin exports. Every export has two formats:
 *   'xlsx' (default) — for Excel: text cells kept exactly as stored, numbers
 *     as numbers, dates in Tashkent time, no formulas;
 *   'csv' — for import into other systems: RFC 4180, comma, UTF-8, values as
 *     stored, formula-looking text prefixed with '.
 * Column definitions: userStats.js, reviewExport.js, adminExports.js.
 */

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

function download(columns, sheetName, rows, filename, format) {
  const name = `${filename}_${tashkentToday()}`;
  if (format === 'csv') {
    downloadBlob(new Blob([csvOf(columns, rows)], { type: 'text/csv;charset=utf-8' }), `${name}.csv`);
    return;
  }
  downloadBlob(new Blob([buildXlsx(sheetOf(sheetName, columns, rows))], { type: XLSX_MIME }), `${name}.xlsx`);
}

/** «Buyurtmalar»: one row per order. */
export const exportOrders = (orders, { filename = 'buyurtmalar', format = 'xlsx' } = {}) =>
  download(ORDER_EXPORT_COLUMNS, 'Buyurtmalar', orderExportRows(orders), filename, format);

/** «Buyurtmalar»: one row per order item (old and current item formats). */
export const exportOrderItems = (orders, { filename = 'buyurtma_pozitsiyalari', format = 'xlsx' } = {}) =>
  download(ORDER_ITEM_EXPORT_COLUMNS, 'Pozitsiyalar', orderItemExportRows(orders), filename, format);

/** «Mahsulotlar»: one row per variant (a product without variants — one row). */
export const exportProducts = (products, { filename = 'mahsulotlar', format = 'xlsx' } = {}) =>
  download(PRODUCT_EXPORT_COLUMNS, 'Mahsulotlar', productExportRows(products), filename, format);

/** «Do'kondagi mijozlar». */
export const exportWalkInCustomers = (customers, { filename = 'dokondagi_mijozlar', format = 'xlsx' } = {}) =>
  download(WALKIN_EXPORT_COLUMNS, 'Mijozlar', walkInExportRows(customers), filename, format);
