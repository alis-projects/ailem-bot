import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { ordersByUser, customersWithOrders, usersToCSV, usersSheet, safeCell, tashkentDay, USER_EXPORT_COLUMNS, ACTIVE_TODAY_UNKNOWN } from '../utils/userStats';
import { buildXlsx, crc32, colName, excelDate } from '../utils/xlsx';
import { users, orders, NASTY, PHONES, IDS, synthetic } from './fixtures/syntheticUsers';

describe('counters', () => {
  test('«Buyurtmali» = customers in the list with a linked order', () => {
    expect(customersWithOrders(users, ordersByUser(orders))).toBe(2);
    expect(customersWithOrders(users, ordersByUser([]))).toBe(0);
  });
  test('«Bugun faol» has no recorded source', () => {
    expect(ACTIVE_TODAY_UNKNOWN).toBe("ma'lumot yo'q");
  });
});

// --- reading the .xlsx back ------------------------------------------------
function unzip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = {};
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    expect(dv.getUint16(p + 8, true)).toBe(0); // stored
    const crc = dv.getUint32(p + 14, true);
    const size = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const extra = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 30, p + 30 + nameLen));
    const data = bytes.subarray(p + 30 + nameLen + extra, p + 30 + nameLen + extra + size);
    expect(crc32(data)).toBe(crc);
    files[name] = new TextDecoder('utf-8', { fatal: true }).decode(data);
    p += 30 + nameLen + extra + size;
  }
  expect(dv.getUint32(bytes.length - 22, true)).toBe(0x06054b50);
  return files;
}
// what Excel shows for an inline string: _xHHHH_ decoded (_x005F_ → _)
const excelUnescape = (s) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

function readSheet(bytes) {
  const files = unzip(bytes);
  const doc = new DOMParser().parseFromString(files['xl/worksheets/sheet1.xml'], 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  const cells = {};
  for (const c of doc.getElementsByTagName('c')) {
    const t = c.getElementsByTagName('t')[0];
    const v = c.getElementsByTagName('v')[0];
    cells[c.getAttribute('r')] = {
      type: c.getAttribute('t'), style: c.getAttribute('s'),
      text: t ? excelUnescape(t.textContent) : null,
      value: v ? v.textContent : null,
      formula: c.getElementsByTagName('f').length > 0
    };
  }
  return { files, cells };
}

describe('users .xlsx (for Excel)', () => {
  const { synth, rows } = synthetic();
  const bytes = buildXlsx(usersSheet(rows));
  const { files, cells } = readSheet(bytes);
  const col = (label) => colName(USER_EXPORT_COLUMNS.findIndex(c => c.label === label));
  const at = (label, i) => cells[`${col(label)}${i + 2}`];
  const TEXT = USER_EXPORT_COLUMNS.filter(c => c.type === 'text');

  test('package parts, header, one row per customer', () => {
    expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    USER_EXPORT_COLUMNS.forEach((c, i) => expect(cells[`${colName(i)}1`].text).toBe(c.label));
    expect(cells[`A${synth.length + 1}`]).toBeTruthy();
    expect(cells[`A${synth.length + 2}`]).toBeUndefined();
  });

  test('no formula anywhere in the file', () => {
    for (const [name, xml] of Object.entries(files)) expect(xml, name).not.toMatch(/<f[\s>/]/);
    expect(Object.values(cells).some(c => c.formula)).toBe(false);
  });

  test('every client text field is a text cell with exactly the stored value', () => {
    synth.forEach((u, i) => {
      for (const c of TEXT) {
        const cell = at(c.label, i);
        const expected = rows[i][c.key];
        if (expected === '') { expect(cell.text ?? '').toBe(''); continue; }
        expect(cell.type, `${c.label} row ${i}`).toBe('inlineStr');
        expect(cell.style, `${c.label} row ${i} Text format`).toBe('1');
        expect(cell.text, `${c.label} row ${i}`).toBe(expected);
      }
    });
    NASTY.forEach((v, i) => {
      const r = users.length + i;
      for (const label of ['Ism', 'Foydalanuvchi nomi', 'Taklif kodi', 'Kim taklif qilgan']) expect(at(label, r).text).toBe(v);
    });
  });

  test('phones keep +998, spaces, brackets and leading zeros', () => {
    NASTY.forEach((_, i) => {
      const r = users.length + i;
      expect(at('Telefon (profil)', r).text).toBe(PHONES[i % PHONES.length]);
      if (i < PHONES.length) expect(at('Telefon (buyurtmalardan)', r).text).toBe(PHONES[i]);
    });
    expect(at('Telefon (profil)', 1).text).toBe('+998901234567');
    expect(at('Telefon (buyurtmalardan)', 0).text).toBe('+998 93 111 22 33');
  });

  test('IDs and Telegram IDs stay text with leading zeros and all digits', () => {
    IDS.forEach((id, i) => {
      const r = users.length + i;
      expect(at('Telegram ID', r).text).toBe(id);
      expect(at('ID', r).text).toBe(`${id}-${i}`);
    });
    expect(at('Telegram ID', 0).text).toBe('5001');
  });

  test('real numeric fields are numbers, the join date is a date', () => {
    synth.forEach((u, i) => {
      for (const label of ['Bonus ballari', 'Takliflar soni', 'Buyurtmalar soni']) {
        const c = at(label, i);
        expect(c.type, label).toBe(null);
        expect(c.style).toBe('3');
        expect(Number.isFinite(Number(c.value))).toBe(true);
      }
    });
    expect(at('Bonus ballari', 0).value).toBe('1200');
    expect(at('Buyurtmalar soni', 0).value).toBe('2');
    expect(at('Takliflar soni', 0).value).toBe('2');
    expect(at('Bonus ballari', users.length + 3).value).toBe('3000.5');
    // 2026-11-20 19:30 UTC = 21.11.2026 in Tashkent
    expect(at("Qo'shilgan sana (Toshkent)", 0)).toMatchObject({ type: null, style: '4', value: String(excelDate({ y: 2026, m: 11, d: 21 })) });
    expect(excelDate({ y: 2026, m: 11, d: 21 })).toBe(46347);
    // 20:30 UTC on 28.11 is already 29.11 in Tashkent
    expect(tashkentDay('2026-11-28T20:30:00Z')).toEqual({ y: 2026, m: 11, d: 29 });
    expect(at('Rol', 1).text).toBe('Kassir');
  });

  test('empty values give empty cells, not "null" / "undefined"', () => {
    expect(at('Telefon (profil)', 0).text ?? '').toBe('');
    expect(at('Telefon (profil)', 2).text ?? '').toBe('');
    expect(at('Kim taklif qilgan', 0).text ?? '').toBe('');
  });
});

// RFC 4180 reader for the comma separated import file
function parseCSV(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

describe('users CSV (for import into other systems)', () => {
  const { synth, rows } = synthetic();
  const csv = usersToCSV(rows);
  const table = parseCSV(csv);
  const header = table[0];
  const at = (label, i) => table[i + 1][header.indexOf(label)];

  test('RFC 4180: header, same column count, one record per customer', () => {
    expect(header).toEqual(USER_EXPORT_COLUMNS.map(c => c.label));
    expect(table).toHaveLength(synth.length + 1);
    for (const r of table) expect(r).toHaveLength(header.length);
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
  });

  test('values as stored: phones, IDs, line breaks, spaces; only formula-looking text gets \'', () => {
    NASTY.forEach((v, i) => {
      const r = users.length + i;
      expect(at('Ism', r)).toBe(safeCell(v));
      expect(at('Telefon (profil)', r)).toBe(PHONES[i % PHONES.length]);
    });
    IDS.forEach((id, i) => expect(at('Telegram ID', users.length + i)).toBe(id));
    expect(at('Ism', users.length + NASTY.indexOf('two\nlines'))).toBe('two\nlines');
    expect(at('Ism', users.length + NASTY.indexOf('  lead and trail  '))).toBe('  lead and trail  ');
    expect(at('Ism', users.length + NASTY.indexOf('=1+1'))).toBe("'=1+1");
    expect(at('Bonus ballari', 0)).toBe('1200');
    expect(at("Qo'shilgan sana (Toshkent)", 0)).toBe('2026-11-21');
  });

  test('safeCell', () => {
    expect(safeCell('  =1+1')).toBe("'  =1+1");
    expect(safeCell(' @x')).toBe("' @x");
    expect(safeCell('+ =x')).toBe("'+ =x");
    expect(safeCell(' +cmd')).toBe("' +cmd");
    expect(safeCell('+998901234567')).toBe('+998901234567');
    expect(safeCell(' +998 90')).toBe(' +998 90');
    expect(safeCell('0012')).toBe('0012');
  });
});

// KPI tiles and export buttons in the section
const m = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() }, exportUsers: vi.fn() }));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => async () => true }));
vi.mock('../components/admin/sections/UserBonusCard', () => ({ default: () => null }));
vi.mock('../utils/csvExport', () => ({ exportUsers: m.exportUsers }));
import { AdminContext } from '../context/AdminContext';
import UsersSection from '../components/admin/sections/UsersSection';

test('KPI: «Buyurtmali» from linked orders, «Bugun faol» = ma\'lumot yo\'q', () => {
  render(<AdminContext.Provider value={{ users, orders, updateUserBonusPoints: vi.fn(), updateUserRole: vi.fn() }}><UsersSection /></AdminContext.Provider>);
  const tile = (label) => screen.getByText(label, { selector: 'p' }).nextSibling.textContent;
  expect(tile('Buyurtmali')).toBe('2');
  expect(tile('Bugun faol')).toBe("ma'lumot yo'q");
  expect(tile('Jami foydalanuvchilar')).toBe('3');
});

test('export: Excel (.xlsx) and CSV (import) are separate options', () => {
  render(<AdminContext.Provider value={{ users, orders, updateUserBonusPoints: vi.fn(), updateUserRole: vi.fn() }}><UsersSection /></AdminContext.Provider>);
  fireEvent.click(screen.getByRole('button', { name: /Excel \(\.xlsx\)/ }));
  expect(m.exportUsers).toHaveBeenLastCalledWith(users, { orders, format: 'xlsx' });
  fireEvent.click(screen.getByRole('button', { name: /CSV \(import\)/ }));
  expect(m.exportUsers).toHaveBeenLastCalledWith(users, { orders, format: 'csv' });
});
