import { ordersByUser } from '../userStats';
import { userExportRows, USER_EXPORT_COLUMNS } from './userExport';
import { reviewExportRows, REVIEW_EXPORT_COLUMNS } from './reviewExport';
import { isoDay, sheetOf, tableToCSV, tashkentDay } from './table';
import { buildXlsx, XLSX_MIME } from './xlsx';
import {
  ORDER_EXPORT_COLUMNS, orderExportRows, ORDER_ITEM_EXPORT_COLUMNS, orderItemExportRows,
  PRODUCT_EXPORT_COLUMNS, productExportRows, WALKIN_EXPORT_COLUMNS, walkInExportRows
} from './adminExports';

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

// Excel uses typed columns. CSV is for import, with formula-like text escaped.
function download(columns, sheetName, rows, filename, format) {
  const name = `${filename}_${isoDay(tashkentDay(new Date()))}`;
  if (format === 'csv') {
    downloadBlob(new Blob([tableToCSV(columns, rows)], { type: 'text/csv;charset=utf-8' }), `${name}.csv`);
    return;
  }
  downloadBlob(new Blob([buildXlsx(sheetOf(sheetName, columns, rows))], { type: XLSX_MIME }), `${name}.xlsx`);
}

export const exportUsers = (users, { orders = [], filename = 'users', format = 'xlsx' } = {}) =>
  download(USER_EXPORT_COLUMNS, 'Foydalanuvchilar', userExportRows(users, ordersByUser(orders)), filename, format);

export const exportReviews = (reviews, { orders = [], filename = 'reviews', format = 'xlsx' } = {}) =>
  download(REVIEW_EXPORT_COLUMNS, 'Sharhlar', reviewExportRows(reviews, orders), filename, format);

/** «Buyurtmalar»: one row per order. */
export const exportOrders = (orders, { filename = 'buyurtmalar', format = 'xlsx' } = {}) =>
  download(ORDER_EXPORT_COLUMNS, 'Buyurtmalar', orderExportRows(orders), filename, format);

/** «Buyurtmalar»: one row per order item (old and current item formats). */
export const exportOrderItems = (orders, { filename = 'buyurtma_pozitsiyalari', format = 'xlsx' } = {}) =>
  download(ORDER_ITEM_EXPORT_COLUMNS, 'Pozitsiyalar', orderItemExportRows(orders), filename, format);

/** «Mahsulotlar»: one row per variant (a product without variants — one row). */
export const exportProducts = (products, { filename = 'mahsulotlar', format = 'xlsx' } = {}) =>
  download(PRODUCT_EXPORT_COLUMNS, 'Mahsulotlar', productExportRows(products), filename, format);

export const exportWalkInCustomers = (customers, { filename = 'dokondagi_mijozlar', format = 'xlsx' } = {}) =>
  download(WALKIN_EXPORT_COLUMNS, 'Mijozlar', walkInExportRows(customers), filename, format);
