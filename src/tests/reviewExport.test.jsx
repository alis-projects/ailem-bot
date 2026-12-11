// «Sharhlar» export (audit 2026-11-29, item 8): .xlsx for Excel, CSV for import.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { REVIEW_EXPORT_COLUMNS, reviewExportRows } from '../utils/export/reviewExport';
import { safeCell, sheetOf, tableToCSV } from '../utils/export/table';
import { buildXlsx, colName, excelDateTime } from '../utils/export/xlsx';
import { reviews, orders, NASTY } from './fixtures/syntheticReviews';
import { readSheet, parseCSV } from './helpers/sheetRead';

const rows = reviewExportRows(reviews, orders);
const col = (label) => REVIEW_EXPORT_COLUMNS.find(c => c.label === label);

test('Uzbek headers, types: text for review / names / IDs, number for the rating', () => {
  expect(REVIEW_EXPORT_COLUMNS.map(c => c.label)).toEqual([
    'Sana (Toshkent)', 'Holati', 'Baho', 'Sharh matni', 'Rasmlar soni', 'Tasdiqlangan xarid',
    'Mijoz', 'Mijoz ID', 'Mahsulot', 'Mahsulot ID', 'Buyurtma raqami', 'Buyurtma ID', 'Sharh ID'
  ]);
  for (const l of ['Sharh matni', 'Mijoz', 'Mijoz ID', 'Mahsulot', 'Mahsulot ID', 'Buyurtma raqami', 'Buyurtma ID', 'Sharh ID']) expect(col(l).type).toBe('text');
  expect(col('Baho').type).toBe('number');
  expect(col('Rasmlar soni').type).toBe('number');
});

test('rows: values as written, Tashkent time, order number, status words', () => {
  expect(rows[0].createdAt).toEqual({ y: 2026, m: 11, d: 21, h: 0, mi: 30 });
  NASTY.forEach((v, i) => { expect(rows[i].comment).toBe(v); expect(rows[i].userName).toBe(v); });
  expect(rows[0].orderNumber).toBe('ORD-1795614637824-38');
  expect(rows[1].orderNumber).toBe('ORD-0012');
  expect(rows[4].orderId).toBe('');
  expect(rows[0].userId).toBe('000');
  expect(rows[0].status).toBe('Tasdiqlangan');
  expect(rows[1].status).toBe('Kutilmoqda');
  expect(rows[0].verified).toBe('Ha');
  expect(rows[1].verified).toBe("Yo'q");
  expect(rows[0].photos).toBe(2);
  expect(rows[1].photos).toBe(0);
});

test('missing / odd values: empty, not "null"; a non-numeric rating is empty', () => {
  const [r] = reviewExportRows([{ id: 'x', rating: 'abc', createdAt: null, approved: false }], []);
  expect(r).toMatchObject({ rating: null, createdAt: null, comment: '', userName: '', orderNumber: '', orderId: '' });
});

describe('.xlsx', () => {
  const { files, cells } = readSheet(buildXlsx(sheetOf('Sharhlar', REVIEW_EXPORT_COLUMNS, rows)));
  const at = (label, i) => cells[`${colName(REVIEW_EXPORT_COLUMNS.findIndex(c => c.label === label))}${i + 2}`];

  test('one sheet «Sharhlar», header row, one row per review', () => {
    expect(files['xl/workbook.xml']).toContain('name="Sharhlar"');
    REVIEW_EXPORT_COLUMNS.forEach((c, i) => expect(cells[`${colName(i)}1`].text).toBe(c.label));
    expect(cells[`A${reviews.length + 1}`]).toBeTruthy();
    expect(cells[`A${reviews.length + 2}`]).toBeUndefined();
  });

  test('no formula anywhere', () => {
    expect(files['xl/worksheets/sheet1.xml']).not.toMatch(/<f[ >]/);
    expect(Object.values(cells).some(c => c.formula)).toBe(false);
  });

  test('review text, names and IDs: text cells with exactly the written value (spaces, line breaks)', () => {
    NASTY.forEach((v, i) => {
      for (const l of ['Sharh matni', 'Mijoz']) {
        expect(at(l, i).type).toBe('inlineStr');
        expect(at(l, i).text).toBe(v);
      }
    });
    expect(at('Mijoz ID', 0).text).toBe('000');
    expect(at('Buyurtma raqami', 1).text).toBe('ORD-0012');
    expect(at('Sharh ID', 3).text).toBe(reviews[3].id);
    expect(at('Mahsulot', 1).text).toBe('Choyshab 1,5');
  });

  test('the review text column wraps, so line breaks show in Excel', () => {
    expect(at('Sharh matni', 0).style).toBe('6');
    expect(files['xl/styles.xml']).toContain('wrapText="1"');
  });

  test('rating and photo count are numbers; the date is a date-time in Tashkent', () => {
    reviews.forEach((r, i) => {
      expect(at('Baho', i).type).toBeNull();
      expect(Number(at('Baho', i).value)).toBe(r.rating);
    });
    expect(Number(at('Rasmlar soni', 0).value)).toBe(2);
    expect(Number(at('Sana (Toshkent)', 0).value)).toBeCloseTo(excelDateTime({ y: 2026, m: 11, d: 21, h: 0, mi: 30 }), 9);
    expect(files['xl/styles.xml']).toContain('formatCode="dd.mm.yyyy hh:mm"');
  });
});

describe('CSV (import)', () => {
  const csv = tableToCSV(REVIEW_EXPORT_COLUMNS, rows);
  const table = parseCSV(csv);
  const header = table[0];
  const at = (label, i) => table[i + 1][header.indexOf(label)];

  test('RFC 4180, comma, one record per review, no BOM', () => {
    expect(header).toEqual(REVIEW_EXPORT_COLUMNS.map(c => c.label));
    expect(table).toHaveLength(reviews.length + 1);
    for (const r of table) expect(r).toHaveLength(header.length);
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
  });

  test('formula-looking text gets \' (also after spaces / tab); everything else as written', () => {
    NASTY.forEach((v, i) => {
      expect(at('Sharh matni', i)).toBe(safeCell(v));
      expect(at('Mijoz', i)).toBe(safeCell(v));
    });
    expect(at('Sharh matni', 0)).toBe("'=1+1");
    expect(at('Sharh matni', 1)).toBe("'  =1+1");
    expect(at('Sharh matni', 2)).toBe("'+cmd|x");
    expect(at('Sharh matni', 3)).toBe("'-2+3");
    expect(at('Sharh matni', 4)).toBe("'@SUM(A1)");
    expect(at('Sharh matni', 13)).toBe("'\tTab bilan");
    expect(at('Sharh matni', 6)).toBe("ikki  bo'shliq   bor");
    expect(at('Sharh matni', 7)).toBe("qator\nko'chishi");
    expect(at('Sharh matni', 11)).toBe('  bosh va oxir  ');
    expect(at('Sharh matni', 10)).toBe('0012');
    expect(at('Sharh matni', 14)).toBe('CRLF\r\nqator');
  });

  test('numbers plain, date-time in Tashkent', () => {
    expect(at('Baho', 0)).toBe('1');
    expect(at('Rasmlar soni', 0)).toBe('2');
    expect(at('Sana (Toshkent)', 0)).toBe('2026-11-21 00:30');
  });
});

// buttons in the section
const m = vi.hoisted(() => ({ exportReviews: vi.fn() }));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => async () => true }));
vi.mock('../components/admin/shared/ReviewPhotos', () => ({ default: () => null }));
vi.mock('../utils/export', () => ({ exportReviews: m.exportReviews }));
import { AdminContext } from '../context/AdminContext';
import ReviewsSection from '../components/admin/sections/ReviewsSection';

test('«Sharhlar»: Excel (.xlsx) and CSV (import) are separate buttons for the shown tab', () => {
  render(<AdminContext.Provider value={{ reviews, orders, approveReview: vi.fn(), deleteReview: vi.fn() }}><ReviewsSection /></AdminContext.Provider>);
  fireEvent.click(screen.getByRole('button', { name: /Excel \(\.xlsx\)/ }));
  expect(m.exportReviews).toHaveBeenLastCalledWith(reviews, { orders, filename: 'sharhlar_all', format: 'xlsx' });
  fireEvent.click(screen.getByRole('button', { name: /Kutilmoqda/ }));
  fireEvent.click(screen.getByRole('button', { name: /CSV \(import\)/ }));
  expect(m.exportReviews).toHaveBeenLastCalledWith(reviews.filter(r => !r.approved), { orders, filename: 'sharhlar_pending', format: 'csv' });
});
