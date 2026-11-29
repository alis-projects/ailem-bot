// «Sharhlar» export (Sharhlar audit 2026-11-29, item 8).
//   .xlsx (default) — for Excel: review text, names and IDs are text cells
//     kept exactly as written (spaces, line breaks, leading zeros, "=1+1"
//     stay text); rating and photo count are numbers; the date is a
//     date-and-time cell in Tashkent time. No formulas in the file.
//   CSV — for import into other systems: RFC 4180, comma, UTF-8, values as
//     written; a text value that looks like a formula gets the ' prefix.

import { tashkentDateTime, tableToCSV } from './userStats';

export const REVIEW_EXPORT_COLUMNS = [
  { key: 'createdAt', label: 'Sana (Toshkent)', type: 'datetime', width: 17 },
  { key: 'status', label: 'Holati', type: 'text', width: 14 },
  { key: 'rating', label: 'Baho', type: 'number', width: 7 },
  { key: 'comment', label: 'Sharh matni', type: 'text', width: 60, wrap: true },
  { key: 'photos', label: 'Rasmlar soni', type: 'number', width: 12 },
  { key: 'verified', label: 'Tasdiqlangan xarid', type: 'text', width: 18 },
  { key: 'userName', label: 'Mijoz', type: 'text', width: 26 },
  { key: 'userId', label: 'Mijoz ID', type: 'text', width: 38 },
  { key: 'productName', label: 'Mahsulot', type: 'text', width: 30 },
  { key: 'productId', label: 'Mahsulot ID', type: 'text', width: 38 },
  { key: 'orderNumber', label: 'Buyurtma raqami', type: 'text', width: 24 },
  { key: 'orderId', label: 'Buyurtma ID', type: 'text', width: 38 },
  { key: 'id', label: 'Sharh ID', type: 'text', width: 38 }
];

const text = (v) => (v === null || v === undefined ? '' : String(v));
const rating = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// orderId → order number, from the orders the admin panel already has
export function orderNumbersById(orders) {
  const map = new Map();
  for (const o of Array.isArray(orders) ? orders : []) {
    if (o?.id === null || o?.id === undefined) continue;
    const n = o.orderNumber ?? o.order_number;
    if (n) map.set(String(o.id), String(n));
  }
  return map;
}

export function reviewExportRows(reviews, orders = []) {
  const numbers = orderNumbersById(orders);
  return (Array.isArray(reviews) ? reviews : []).map(r => {
    const orderId = text(r.orderId ?? r.order_id);
    const images = r.images ?? r.photos;
    return {
      id: text(r.id),
      createdAt: tashkentDateTime(r.createdAt ?? r.created_at),
      status: r.approved ? 'Tasdiqlangan' : 'Kutilmoqda',
      rating: rating(r.rating),
      comment: text(r.comment),
      photos: Array.isArray(images) ? images.length : 0,
      verified: r.verified === true ? 'Ha' : "Yo'q",
      userName: text(r.userName ?? r.user_name),
      userId: text(r.userId ?? r.user_id),
      productName: text(r.productName ?? r.product_name),
      productId: text(r.productId ?? r.product_id),
      orderNumber: orderId ? (numbers.get(orderId) || '') : '',
      orderId
    };
  });
}

// .xlsx input: columns + rows as arrays in column order
export function reviewsSheet(rows) {
  return {
    sheetName: 'Sharhlar',
    columns: REVIEW_EXPORT_COLUMNS.map(({ label, type, width, wrap }) => ({ label, type, width, wrap })),
    rows: (rows || []).map(r => REVIEW_EXPORT_COLUMNS.map(c => r[c.key]))
  };
}

export function reviewsToCSV(rows) {
  return tableToCSV(REVIEW_EXPORT_COLUMNS, rows);
}
