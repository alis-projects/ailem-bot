// Admin exports «Buyurtmalar» / «Mahsulotlar» / «Do'kondagi mijozlar»
// (admin launch review 2026-11-30): .xlsx for Excel, CSV for import.
// Synthetic data only.
import React from 'react';
import { describe, expect, test, vi } from 'vitest';
import { exportOrders, exportProducts } from '../utils/export';
import {
  ORDER_EXPORT_COLUMNS, orderExportRows, ORDER_ITEM_EXPORT_COLUMNS, orderItemExportRows,
  PRODUCT_EXPORT_COLUMNS, productExportRows, WALKIN_EXPORT_COLUMNS, walkInExportRows
} from '../utils/export/adminExports';
import { sheetOf, tableToCSV } from '../utils/export/table';
import { buildXlsx, colName, excelDateTime, XLSX_MIME } from '../utils/export/xlsx';
import { NASTY } from './fixtures/syntheticReviews';
import { readSheet, parseCSV } from './helpers/sheetRead';

const PHONE = '+998901234567';
// 19:30 UTC on 20.11 = 00:30 on 21.11 in Tashkent
const T = '2026-11-20T19:30:00Z';

const orders = [
  {
    id: 'ORD-1795614637824-38', dbId: '00f1c2d3-0000-4000-8000-000000000001', orderNumber: 'ORD-1795614637824-38',
    createdAt: T, status: 'delivered', paymentMethod: 'payme', paymeState: 2,
    userId: '000', userName: NASTY[0], userPhone: PHONE,
    subtotal: 240000, deliveryFee: 21000, bonusDiscount: 5000, total: 256000,
    deliveryInfo: { type: 'pickup', courier: 'UzPost', fullName: NASTY[7], phone: '+998 90 000 00 12', state: 'Toshkent', city: 'Chilonzor', pickupPoint: { name: '=Punkt 91', address: NASTY[6] } },
    // current item format
    items: [{ productId: 'p-1', productName: NASTY[4], price: 120000, quantity: 2, color: 'Oq', size: '1,5', variantId: 'v-0012' }]
  },
  {
    id: 'ORD-0012', dbId: 'uuid-2', order_number: '001234567890123456789', created_at: '2026-11-21T05:00:00Z', status: 'pending',
    user_name: 'Eski', user_phone: '0012', subtotal: 100000, delivery_fee: 0, total: 100000,
    shipping_payment_type: 'postpaid', delivery_info: { type: 'home_delivery', district: 'Yunusobod', address: 'uy\n12' },
    // old item format
    items: [{ id: 'p-2', name: 'Choyshab', price: 50000, quantity: 2, selectedColor: "Ko'k", selectedSize: '2' }]
  }
];

const products = [
  { id: 'p-1', name: NASTY[0], category: 'Choyshablar', visible: true, price: 100000, originalPrice: 130000, weight: 1.2, createdAt: T,
    volume_pricing: [{ min_qty: 1, max_qty: 9, price: 100000 }, { min_qty: 10, max_qty: null, price: 90000 }],
    variants: [
      { variant_id: 'v-1', color: 'Oq', size: '1,5', sku: '0012', barcode: '04600000000017', stock: 3, price: 0 },
      { variant_id: 'v-2', color: 'Oq', size: '2', sku: '=SKU', barcode: '', stock: 0, price: 120000, weight: 1.5, volume_pricing: [{ min_qty: 5, price: 110000 }] }
    ] },
  { id: 'p-2', name: 'Sochiq', category: 'Sochiqlar', visible: false, price: 30000, stock: 7, sku: 'S-01', barcode: '0001', variants: [] }
];

const walkIn = [
  { id: 'w-1', name: NASTY[1], phone: PHONE, total_orders: 2, total_spent: 350000, notes: NASTY[7], created_at: T },
  { id: 'w-2', name: 'Ali', phone: '0012', created_at: null }
];

describe('orders', () => {
  const rows = orderExportRows(orders);
  test('values as stored, Uzbek status / payment / delivery, Tashkent time, both item formats counted', () => {
    expect(rows[0]).toMatchObject({
      orderNumber: 'ORD-1795614637824-38', orderId: '00f1c2d3-0000-4000-8000-000000000001', createdAt: { y: 2026, m: 11, d: 21, h: 0, mi: 30 },
      status: 'Yetkazilgan', payment: 'Payme', paymeState: "To'langan", customerName: '=1+1', customerPhone: PHONE,
      itemsCount: 1, quantity: 2, subtotal: 240000, deliveryFee: 21000, bonusDiscount: 5000, total: 256000,
      delivery: 'UzPost', recipientName: NASTY[7], recipientPhone: '+998 90 000 00 12', customerId: '000'
    });
    expect(rows[0].address).toBe(`Olib ketish punkti: =Punkt 91\nPunkt manzili: ${NASTY[6]}\nViloyat / shahar: Toshkent, Chilonzor`);
    expect(rows[1]).toMatchObject({ status: 'Kutilmoqda', customerPhone: '0012', delivery: "Yandex (Toshkent bo'ylab)", deliveryFee: 0, quantity: 2 });
    expect(rows[1].deliveryNote).toMatch(/Yandex'ga haqiqiy narx bo'yicha alohida to'lanadi/);
    expect(rows[1].address).toBe('Tuman: Yunusobod\nManzil: uy\n12');
  });

  test('.xlsx: phones / names / IDs are text cells exactly as stored, money is numbers, no formulas', () => {
    const { files, cells } = readSheet(buildXlsx(sheetOf('Buyurtmalar', ORDER_EXPORT_COLUMNS, rows)));
    const at = (label, i) => cells[`${colName(ORDER_EXPORT_COLUMNS.findIndex(c => c.label === label))}${i + 2}`];
    expect(files['xl/workbook.xml']).toContain('name="Buyurtmalar"');
    expect(files['xl/worksheets/sheet1.xml']).not.toMatch(/<f[ >]/);
    expect(at('Mijoz telefoni', 0)).toMatchObject({ type: 'inlineStr', text: PHONE });
    expect(at('Mijoz telefoni', 1)).toMatchObject({ type: 'inlineStr', text: '0012' });
    expect(at('Buyurtma raqami', 1)).toMatchObject({ type: 'inlineStr', text: '001234567890123456789' });
    expect(at('Mijoz', 0).text).toBe('=1+1');
    expect(at('Qabul qiluvchi', 0).text).toBe(NASTY[7]);
    expect(at('Mijoz ID', 0).text).toBe('000');
    expect(at("Jami (so'm)", 0).type).toBeNull();
    expect(Number(at("Jami (so'm)", 0).value)).toBe(256000);
    expect(Number(at('Sana (Toshkent)', 0).value)).toBeCloseTo(excelDateTime({ y: 2026, m: 11, d: 21, h: 0, mi: 30 }), 9);
    ORDER_EXPORT_COLUMNS.forEach((c, i) => expect(cells[`${colName(i)}1`].text).toBe(c.label));
  });

  test('CSV: comma, values as stored, formula guard, phone keeps +998', () => {
    const t = parseCSV(tableToCSV(ORDER_EXPORT_COLUMNS, rows));
    const at = (label, i) => t[i + 1][t[0].indexOf(label)];
    expect(t).toHaveLength(3);
    expect(at('Mijoz telefoni', 0)).toBe(PHONE);
    expect(at('Mijoz', 0)).toBe("'=1+1");
    expect(at('Qabul qiluvchi', 0)).toBe(NASTY[7]);
    expect(at('Sana (Toshkent)', 0)).toBe('2026-11-21 00:30');
    expect(at("Jami (so'm)", 1)).toBe('100000');
  });

  test('empty list → header only', () => {
    expect(parseCSV(tableToCSV(ORDER_EXPORT_COLUMNS, orderExportRows([])))).toHaveLength(1);
    expect(readSheet(buildXlsx(sheetOf('Buyurtmalar', ORDER_EXPORT_COLUMNS, []))).cells.A2).toBeUndefined();
  });
});

describe('order items', () => {
  const rows = orderItemExportRows(orders);
  test('current format { productName, color, size } is no longer empty; old format still read', () => {
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ orderNumber: 'ORD-1795614637824-38', productName: '@SUM(A1)', color: 'Oq', size: '1,5', quantity: 2, unitPrice: 120000, lineTotal: 240000, productId: 'p-1', variantId: 'v-0012' });
    expect(rows[1]).toMatchObject({ orderNumber: '001234567890123456789', productName: 'Choyshab', color: "Ko'k", size: '2', quantity: 2, unitPrice: 50000, lineTotal: 100000, productId: 'p-2', variantId: '' });
  });
  test('.xlsx: size «1,5» and variant id stay text', () => {
    const { cells } = readSheet(buildXlsx(sheetOf('Pozitsiyalar', ORDER_ITEM_EXPORT_COLUMNS, rows)));
    const at = (label, i) => cells[`${colName(ORDER_ITEM_EXPORT_COLUMNS.findIndex(c => c.label === label))}${i + 2}`];
    expect(at("O'lcham", 0)).toMatchObject({ type: 'inlineStr', text: '1,5' });
    expect(at('Variant ID', 0).text).toBe('v-0012');
    expect(at('Mahsulot', 0).text).toBe('@SUM(A1)');
  });
});

describe('products', () => {
  const rows = productExportRows(products);
  test('one row per variant; product without variants = one row; price 0 on a variant = product price', () => {
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ name: '=1+1', visible: "Ko'rinadi", color: 'Oq', size: '1,5', sku: '0012', barcode: '04600000000017', price: 100000, originalPrice: 130000, stock: 3, weight: 1.2, variantId: 'v-1', createdAt: { y: 2026, m: 11, d: 21 } });
    expect(PRODUCT_EXPORT_COLUMNS.map(c => c.key)).not.toContain('volumeTiers');
    expect(rows.every(row => !Object.hasOwn(row, 'volumeTiers'))).toBe(true);
    expect(rows[1]).toMatchObject({ sku: '=SKU', price: 120000, stock: 0, weight: 1.5 });
    expect(rows[2]).toMatchObject({ name: 'Sochiq', visible: 'Yashirin', color: '', sku: 'S-01', barcode: '0001', price: 30000, stock: 7, variantId: '' });
  });
  test('.xlsx: SKU / barcode with leading zeros are text, stock 0 is the number 0', () => {
    const { cells, files } = readSheet(buildXlsx(sheetOf('Mahsulotlar', PRODUCT_EXPORT_COLUMNS, rows)));
    const at = (label, i) => cells[`${colName(PRODUCT_EXPORT_COLUMNS.findIndex(c => c.label === label))}${i + 2}`];
    expect(files['xl/worksheets/sheet1.xml']).not.toMatch(/<f[ >]/);
    expect(at('SKU', 0)).toMatchObject({ type: 'inlineStr', text: '0012' });
    expect(at('Shtrix-kod', 0)).toMatchObject({ type: 'inlineStr', text: '04600000000017' });
    expect(at('SKU', 1).text).toBe('=SKU');
    expect(Number(at('Qoldiq', 1).value)).toBe(0);
  });
  test('CSV: SKU formula guard', () => {
    const t = parseCSV(tableToCSV(PRODUCT_EXPORT_COLUMNS, rows));
    expect(t[2][t[0].indexOf('SKU')]).toBe("'=SKU");
    expect(t[1][t[0].indexOf('Shtrix-kod')]).toBe('04600000000017');
  });
});

describe('walk-in customers', () => {
  const rows = walkInExportRows(walkIn);
  test('phone and name kept as stored (old CSV collapsed spaces and line breaks)', () => {
    expect(rows[0]).toMatchObject({ name: NASTY[1], phone: PHONE, ordersCount: 2, totalSpent: 350000, notes: NASTY[7] });
    expect(rows[1]).toMatchObject({ phone: '0012', ordersCount: 0, totalSpent: 0, createdAt: null });
    const { cells } = readSheet(buildXlsx(sheetOf('Mijozlar', WALKIN_EXPORT_COLUMNS, rows)));
    expect(cells.B2).toMatchObject({ type: 'inlineStr', text: PHONE });
    expect(cells.B3.text).toBe('0012');
    expect(cells.A2.text).toBe(NASTY[1]);
    const t = parseCSV(tableToCSV(WALKIN_EXPORT_COLUMNS, rows));
    expect(t[1][0]).toBe("'" + NASTY[1]);
  });
});

test('order and product downloads default to Excel and still offer CSV', () => {
  const createObjectURL = vi.fn(() => 'blob:admin-export');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  vi.setSystemTime(new Date(T));
  const filenames = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    filenames.push(this.download);
  });

  try {
    exportOrders(orders);
    exportProducts(products);
    exportOrders(orders, { format: 'csv' });
    exportProducts(products, { format: 'csv' });

    expect(filenames).toEqual([
      'buyurtmalar_2026-11-21.xlsx', 'mahsulotlar_2026-11-21.xlsx',
      'buyurtmalar_2026-11-21.csv', 'mahsulotlar_2026-11-21.csv'
    ]);
    expect(createObjectURL.mock.calls.map(([blob]) => blob.type)).toEqual([
      XLSX_MIME, XLSX_MIME, 'text/csv;charset=utf-8', 'text/csv;charset=utf-8'
    ]);
    expect(revokeObjectURL).toHaveBeenCalledTimes(4);
  } finally {
    click.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
