// Admin exports for «Buyurtmalar», «Mahsulotlar» and «Do'kondagi mijozlar»
// (admin launch review 2026-11-30). Same approach as users (#40) and
// reviews (#47):
//   .xlsx — for Excel: phones, IDs, names, addresses, SKU and barcodes are
//     text cells kept exactly as stored (+998…, leading zeros, "=1+1" stays
//     text); money, quantities and stock are numbers; dates in Tashkent time.
//     No formulas in the file.
//   CSV — for import into other systems: RFC 4180, comma, UTF-8, values as
//     stored; a text value that looks like a formula gets the ' prefix.
//
// The old `;` CSV turned phones into 9,989E+11, dropped line breaks and
// double spaces, had no formula guard and English headers; the order-items
// export also left «Product» / «Variant» empty for orders in the current
// item format ({ productName, color, size }).

import { tashkentDateTime, tashkentDay, tableToCSV } from './userStats';
import { statusLabelUz, paymentInfo, deliveryInfo, NO_DATA } from './orderCard';
import { itemName, itemProductId } from './myReviews';

const text = (v) => (v === null || v === undefined ? '' : String(v));
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const money = (v) => num(v) ?? 0;
const orderDate = (o) => tashkentDateTime(o?.createdAt ?? o?.created_at);
const orderNo = (o) => text(o?.orderNumber ?? o?.order_number ?? o?.id);
const orderUuid = (o) => text(o?.dbId ?? (o?.order_number ? o?.id : ''));
const lines = (pairs) => pairs.filter(([, v]) => v && v !== NO_DATA).map(([k, v]) => `${k}: ${v}`).join('\n');

// ------------------------------------------------------------------ orders
export const ORDER_EXPORT_COLUMNS = [
  { key: 'orderNumber', label: 'Buyurtma raqami', type: 'text', width: 24 },
  { key: 'createdAt', label: 'Sana (Toshkent)', type: 'datetime', width: 17 },
  { key: 'status', label: 'Holati', type: 'text', width: 16 },
  { key: 'payment', label: "To'lov usuli", type: 'text', width: 18 },
  { key: 'paymeState', label: 'Payme holati', type: 'text', width: 24 },
  { key: 'customerName', label: 'Mijoz', type: 'text', width: 26 },
  { key: 'customerPhone', label: 'Mijoz telefoni', type: 'text', width: 18 },
  { key: 'itemsCount', label: 'Pozitsiyalar soni', type: 'number', width: 12 },
  { key: 'quantity', label: 'Mahsulotlar soni', type: 'number', width: 12 },
  { key: 'subtotal', label: "Mahsulotlar summasi (so'm)", type: 'number', width: 16 },
  { key: 'deliveryFee', label: "Yetkazib berish (so'm)", type: 'number', width: 14 },
  { key: 'bonusDiscount', label: "Bonus chegirma (so'm)", type: 'number', width: 14 },
  { key: 'total', label: "Jami (so'm)", type: 'number', width: 14 },
  { key: 'delivery', label: 'Yetkazib berish usuli', type: 'text', width: 24 },
  { key: 'deliveryNote', label: "Yetkazib berish to'lovi", type: 'text', width: 30, wrap: true },
  { key: 'recipientName', label: 'Qabul qiluvchi', type: 'text', width: 24 },
  { key: 'recipientPhone', label: 'Qabul qiluvchi telefoni', type: 'text', width: 18 },
  { key: 'address', label: 'Manzil / punkt', type: 'text', width: 40, wrap: true },
  { key: 'orderId', label: 'Buyurtma ID', type: 'text', width: 38 },
  { key: 'customerId', label: 'Mijoz ID', type: 'text', width: 38 }
];

export function orderExportRows(orders) {
  return (Array.isArray(orders) ? orders : []).map(o => {
    const d = o?.deliveryInfo || o?.delivery_info || {};
    const items = Array.isArray(o?.items) ? o.items : [];
    const pay = paymentInfo(o);
    const del = deliveryInfo(o);
    return {
      orderNumber: orderNo(o),
      createdAt: orderDate(o),
      status: text(statusLabelUz(o?.status)),
      payment: pay.label === NO_DATA ? '' : pay.label,
      paymeState: text(pay.paymeState),
      customerName: text(o?.userName ?? o?.user_name),
      customerPhone: text(o?.userPhone ?? o?.user_phone),
      itemsCount: items.length,
      quantity: items.reduce((s, i) => s + (num(i?.quantity) ?? 0), 0),
      subtotal: money(o?.subtotal),
      deliveryFee: money(o?.deliveryFee ?? o?.delivery_fee),
      bonusDiscount: money(o?.bonusDiscount ?? o?.bonus_discount),
      total: money(o?.total),
      delivery: del.kind === NO_DATA ? '' : text(del.kind),
      deliveryNote: text(del.postpaidNote),
      recipientName: text(d.fullName ?? d.recipientName ?? o?.recipientName),
      recipientPhone: text(d.phone ?? d.recipientPhone ?? o?.recipientPhone),
      address: lines(del.lines),
      orderId: orderUuid(o),
      customerId: text(o?.userId ?? o?.user_id)
    };
  });
}

// --------------------------------------------------------------- order items
export const ORDER_ITEM_EXPORT_COLUMNS = [
  { key: 'orderNumber', label: 'Buyurtma raqami', type: 'text', width: 24 },
  { key: 'createdAt', label: 'Sana (Toshkent)', type: 'datetime', width: 17 },
  { key: 'status', label: 'Holati', type: 'text', width: 16 },
  { key: 'customerName', label: 'Mijoz', type: 'text', width: 26 },
  { key: 'productName', label: 'Mahsulot', type: 'text', width: 32 },
  { key: 'color', label: 'Rang', type: 'text', width: 14 },
  { key: 'size', label: "O'lcham", type: 'text', width: 14 },
  { key: 'quantity', label: 'Soni', type: 'number', width: 8 },
  { key: 'unitPrice', label: "Narxi (so'm)", type: 'number', width: 14 },
  { key: 'lineTotal', label: "Summa (so'm)", type: 'number', width: 14 },
  { key: 'productId', label: 'Mahsulot ID', type: 'text', width: 38 },
  { key: 'variantId', label: 'Variant ID', type: 'text', width: 38 }
];

export function orderItemExportRows(orders) {
  const out = [];
  for (const o of Array.isArray(orders) ? orders : []) {
    for (const it of Array.isArray(o?.items) ? o.items : []) {
      const quantity = num(it?.quantity);
      const unitPrice = num(it?.price);
      out.push({
        orderNumber: orderNo(o),
        createdAt: orderDate(o),
        status: text(statusLabelUz(o?.status)),
        customerName: text(o?.userName ?? o?.user_name),
        productName: itemName(it),
        color: text(it?.color ?? it?.selectedColor),
        size: text(it?.size ?? it?.selectedSize),
        quantity,
        unitPrice,
        lineTotal: num(it?.lineTotal) ?? (quantity !== null && unitPrice !== null ? quantity * unitPrice : null),
        productId: itemProductId(it),
        variantId: text(it?.variantId ?? it?.variant_id)
      });
    }
  }
  return out;
}

// ----------------------------------------------------------------- products
// one row per variant (stock, SKU, price and barcode live on the variant);
// a product without variants is one row
export const PRODUCT_EXPORT_COLUMNS = [
  { key: 'name', label: 'Mahsulot', type: 'text', width: 32 },
  { key: 'category', label: 'Kategoriya', type: 'text', width: 20 },
  { key: 'visible', label: 'Holati', type: 'text', width: 12 },
  { key: 'color', label: 'Rang', type: 'text', width: 14 },
  { key: 'size', label: "O'lcham", type: 'text', width: 14 },
  { key: 'sku', label: 'SKU', type: 'text', width: 18 },
  { key: 'barcode', label: 'Shtrix-kod', type: 'text', width: 18 },
  { key: 'price', label: "Narxi (so'm)", type: 'number', width: 14 },
  { key: 'originalPrice', label: "Eski narxi (so'm)", type: 'number', width: 14 },
  { key: 'stock', label: 'Qoldiq', type: 'number', width: 10 },
  { key: 'weight', label: "Og'irligi (kg)", type: 'number', width: 12 },
  { key: 'volumeTiers', label: 'Ulgurji narxlar', type: 'text', width: 30, wrap: true },
  { key: 'createdAt', label: "Qo'shilgan sana (Toshkent)", type: 'date', width: 16 },
  { key: 'productId', label: 'Mahsulot ID', type: 'text', width: 38 },
  { key: 'variantId', label: 'Variant ID', type: 'text', width: 38 }
];

const tiers = (list) => (Array.isArray(list) ? list : [])
  .filter(t => t && num(t.price ?? t.unit_price) !== null)
  .map(t => {
    const min = num(t.min_qty ?? t.minQty);
    const max = num(t.max_qty ?? t.maxQty);
    const range = max !== null ? `${min ?? 1}–${max}` : `${min ?? 1}+`;
    return `${range} dona: ${num(t.price ?? t.unit_price)}`;
  })
  .join('\n');

export function productExportRows(products) {
  const out = [];
  for (const p of Array.isArray(products) ? products : []) {
    const base = {
      name: text(p?.name),
      category: text(p?.category ?? p?.category_name),
      visible: p?.visible === false ? 'Yashirin' : "Ko'rinadi",
      originalPrice: num(p?.originalPrice ?? p?.original_price),
      weight: num(p?.weight),
      createdAt: tashkentDay(p?.createdAt ?? p?.created_at),
      productId: text(p?.id)
    };
    const productTiers = p?.volumePricing ?? p?.volume_pricing;
    const variants = Array.isArray(p?.variants) ? p.variants : [];
    if (variants.length === 0) {
      out.push({ ...base, color: '', size: '', sku: text(p?.sku), barcode: text(p?.barcode), price: num(p?.price), stock: num(p?.stock), volumeTiers: tiers(productTiers), variantId: '' });
      continue;
    }
    for (const v of variants) {
      const own = num(v?.price);
      const vt = Array.isArray(v?.volume_pricing) && v.volume_pricing.length ? v.volume_pricing : productTiers;
      out.push({
        ...base,
        color: text(v?.color),
        size: text(v?.size),
        sku: text(v?.sku),
        barcode: text(v?.barcode),
        // 0 / empty = the product's price (same rule as the server)
        price: own !== null && own > 0 ? own : num(p?.price),
        stock: num(v?.stock),
        weight: num(v?.weight) ?? base.weight,
        volumeTiers: tiers(vt),
        variantId: text(v?.variant_id ?? v?.id)
      });
    }
  }
  return out;
}

// ------------------------------------------------------ walk-in customers
export const WALKIN_EXPORT_COLUMNS = [
  { key: 'name', label: 'Ism', type: 'text', width: 26 },
  { key: 'phone', label: 'Telefon', type: 'text', width: 18 },
  { key: 'ordersCount', label: 'Buyurtmalar soni', type: 'number', width: 14 },
  { key: 'totalSpent', label: "Jami xarid (so'm)", type: 'number', width: 16 },
  { key: 'notes', label: 'Izoh', type: 'text', width: 36, wrap: true },
  { key: 'createdAt', label: "Qo'shilgan sana (Toshkent)", type: 'date', width: 16 },
  { key: 'id', label: 'ID', type: 'text', width: 38 }
];

export function walkInExportRows(customers) {
  return (Array.isArray(customers) ? customers : []).map(c => ({
    name: text(c?.name),
    phone: text(c?.phone),
    ordersCount: num(c?.total_orders ?? c?.totalOrders) ?? 0,
    totalSpent: num(c?.total_spent ?? c?.totalSpent) ?? 0,
    notes: text(c?.notes),
    createdAt: tashkentDay(c?.created_at ?? c?.createdAt),
    id: text(c?.id)
  }));
}

// ------------------------------------------------------------------ shared
export function sheetOf(sheetName, columns, rows) {
  return {
    sheetName,
    columns: columns.map(({ label, type, width, wrap }) => ({ label, type, width, wrap })),
    rows: (rows || []).map(r => columns.map(c => r[c.key]))
  };
}
export const csvOf = (columns, rows) => tableToCSV(columns, rows);
