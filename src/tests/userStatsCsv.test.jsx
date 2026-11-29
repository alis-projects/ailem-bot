import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { ordersByUser, customersWithOrders, userCsvRows, usersToCSV, textCell, safeCell, ACTIVE_TODAY_UNKNOWN } from '../utils/userStats';

const users = [
  { id: 'u1', name: "Oʻgʻiloy Toʻxtayeva", username: 'ogiloy', telegramId: 5001, phone: '', role: 'customer', bonusPoints: 1200, referralCode: 'AB12', referredBy: null, referrals: 2, createdAt: '2026-11-20T19:30:00Z' },
  { id: 'u2', name: 'Shahzod "Shoh" G‘ulomov', username: '', telegramId: 5002, phone: '+998901234567', role: 'cashier', bonusPoints: 0, referralCode: 'CD34', referredBy: 'AB12', referrals: 0, createdAt: '2026-01-05T10:00:00Z' },
  { id: 'u3', name: '=HYPERLINK("http://x")', username: '@evil', telegramId: 5003, phone: null, role: 'customer', bonusPoints: 50, referralCode: '-1+2', referrals: 0, createdAt: '2026-11-01T00:00:00Z' }
];
const orders = [
  { userId: 'u1', userPhone: '+998 93 111 22 33' },
  { userId: 'u1', deliveryInfo: { phone: '+998 93 111 22 33' } },
  { userId: 'u2', userPhone: '+998901234567' },
  { userId: 'not-in-list', userPhone: '+998 90 000 00 00' }
];

describe('counters', () => {
  test('«Buyurtmali» = customers in the list with a linked order', () => {
    expect(customersWithOrders(users, ordersByUser(orders))).toBe(2);
    expect(customersWithOrders(users, ordersByUser([]))).toBe(0);
  });
  test('«Bugun faol» has no recorded source', () => {
    expect(ACTIVE_TODAY_UNKNOWN).toBe("ma'lumot yo'q");
  });
});

// RFC 4180 reader for the ; separated export
function parseCSV(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ';') { row.push(cell); cell = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows;
}
// What a spreadsheet shows for a cell: a text cell ="a"&"b" is the string ab;
// anything else that starts with = would be a live formula.
const STRING_FORMULA = /^="(?:[^"]|"")*"(?:&"(?:[^"]|"")*")*$/;
function shown(cell) {
  if (!cell.startsWith('=')) return { text: cell, formula: false };
  if (!STRING_FORMULA.test(cell)) return { text: cell, formula: true };
  const parts = cell.slice(1).split(/"&"/).map(p => p.replace(/^"|"$/g, '').replace(/""/g, '"'));
  for (const p of parts) expect(p.length).toBeLessThanOrEqual(255);
  return { text: parts.join(''), formula: false };
}

// synthetic values a customer can type (no real data)
const NASTY = [
  '=1+1', '  =1+1', '\u00a0=SUM(A1:A9)', '\u200b@cmd', '+ =x', '+cmd|x', ' +cmd', '-2+3', ' -2+3', '@evil',
  '=HYPERLINK("http://x","bos")', '\t=1', "'quoted", 'a;b;c', 'two\nlines', '0012', '1E5', '12-03',
  'Oʻgʻiloy Toʻxtayeva', 'Мадина "Юлдашева"', '😀'.repeat(200), 'x'.repeat(600)
];
const PHONES = ['+998901234567', '+998 90 123 45 67', '  +998 (90) 123-45-67 ', '90 123 45 67', '998901234567', '+998901234567 / +998935550011'];

describe('users CSV', () => {
  const synth = [
    ...users,
    ...NASTY.map((v, i) => ({ id: `s${i}`, name: v, username: v, telegramId: 7000000000 + i, phone: PHONES[i % PHONES.length], referralCode: v, referredBy: v, createdAt: '2026-11-29T00:00:00Z' }))
  ];
  const synthOrders = [...orders, ...PHONES.map((p, i) => ({ userId: `s${i}`, deliveryInfo: { phone: p } }))];
  const rows = userCsvRows(synth, ordersByUser(synthOrders));
  const csv = usersToCSV(rows);
  const table = parseCSV(csv);
  const header = table[0];
  const col = (r, name) => shown(table[r][header.indexOf(name)]);

  test('header and every row have the same columns; one row per customer', () => {
    expect(header).toEqual(['ID', 'Ism', 'Foydalanuvchi nomi', 'Telegram ID', 'Telefon (profil)', 'Telefon (buyurtmalardan)', 'Rol', 'Bonus ballari', 'Taklif kodi', 'Kim taklif qilgan', 'Takliflar soni', 'Buyurtmalar soni', "Qo'shilgan sana (Toshkent)"]);
    expect(table).toHaveLength(synth.length + 1);
    for (const r of table) expect(r).toHaveLength(header.length);
    expect(col(1, 'ID').text).toBe('u1');
    expect(col(1, 'Ism').text).toBe('Oʻgʻiloy Toʻxtayeva');
    expect(col(1, 'Telegram ID').text).toBe('5001');
    expect(col(1, 'Telefon (buyurtmalardan)').text).toBe('+998 93 111 22 33');
    expect(table[1][header.indexOf('Rol')]).toBe('Mijoz');
    expect(table[1][header.indexOf('Bonus ballari')]).toBe('1200');
    expect(table[1][header.indexOf('Buyurtmalar soni')]).toBe('2');
    expect(table[1][header.indexOf("Qo'shilgan sana (Toshkent)")]).toBe('21.11.2026');
    expect(col(2, 'Ism').text).toBe('Shahzod "Shoh" G‘ulomov');
    expect(table[2][header.indexOf('Rol')]).toBe('Kassir');
  });

  test('every client text field opens as exactly the typed text, never as a formula', () => {
    const textCols = ['ID', 'Ism', 'Foydalanuvchi nomi', 'Telegram ID', 'Telefon (profil)', 'Telefon (buyurtmalardan)', 'Taklif kodi', 'Kim taklif qilgan'];
    synth.forEach((u, i) => {
      for (const c of textCols) {
        const cell = table[i + 1][header.indexOf(c)];
        if (cell === '') continue;
        const v = shown(cell);
        expect(v.formula, `${c} row ${i + 1}: ${cell}`).toBe(false);
        expect(cell.startsWith('="'), `${c} row ${i + 1} is a text cell`).toBe(true);
      }
    });
    NASTY.forEach((v, i) => {
      const r = users.length + i + 1;
      const expected = v.replace(/\r\n|\r|\n/g, ' ');
      for (const c of ['Ism', 'Foydalanuvchi nomi', 'Taklif kodi', 'Kim taklif qilgan']) expect(col(r, c).text).toBe(expected);
    });
  });

  test('phones keep their original form: +, spaces, brackets, leading spaces', () => {
    NASTY.forEach((_, i) => {
      const r = users.length + i + 1;
      const p = PHONES[i % PHONES.length];
      expect(col(r, 'Telefon (profil)').text).toBe(p);
      if (i < PHONES.length) expect(col(r, 'Telefon (buyurtmalardan)').text).toBe(p);
    });
    expect(col(2, 'Telefon (profil)').text).toBe('+998901234567');
  });

  test('UTF-8 survives; quotes are escaped', () => {
    const back = new TextDecoder('utf-8').decode(new TextEncoder().encode(csv));
    expect(back).toContain('Oʻgʻiloy Toʻxtayeva');
    expect(col(users.length + NASTY.indexOf('Мадина "Юлдашева"') + 1, 'Ism').text).toBe('Мадина "Юлдашева"');
  });

  test('textCell / safeCell', () => {
    expect(textCell('')).toBe('');
    expect(textCell(null)).toBe('');
    expect(textCell('+998 90 123 45 67')).toEqual({ text: '+998 90 123 45 67', formula: '="+998 90 123 45 67"' });
    expect(textCell('x'.repeat(300)).formula).toBe(`="${'x'.repeat(255)}"&"${'x'.repeat(45)}"`);
    // too long for a formula: falls back to a ' prefixed plain value
    expect(textCell('=' + 'y'.repeat(9000)).formula).toBe(null);
    expect(safeCell('  =1+1')).toBe("'  =1+1");
    expect(safeCell('\u00a0@x')).toBe("'\u00a0@x");
    expect(safeCell('+ =x')).toBe("'+ =x");
    expect(safeCell(' +cmd')).toBe("' +cmd");
    expect(safeCell('+998901234567')).toBe('+998901234567');
    expect(safeCell(' +998 90')).toBe(' +998 90');
    const long = parseCSV(usersToCSV([{ name: textCell('=' + 'y'.repeat(9000)) }]))[1][header.indexOf('Ism')];
    expect(long.startsWith("'=")).toBe(true);
  });
});

// KPI tiles in the section
const m = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => async () => true }));
vi.mock('../components/admin/sections/UserBonusCard', () => ({ default: () => null }));
import { AdminContext } from '../context/AdminContext';
import UsersSection from '../components/admin/sections/UsersSection';

test('KPI: «Buyurtmali» from linked orders, «Bugun faol» = ma\'lumot yo\'q', () => {
  render(<AdminContext.Provider value={{ users, orders, updateUserBonusPoints: vi.fn(), updateUserRole: vi.fn() }}><UsersSection /></AdminContext.Provider>);
  const tile = (label) => screen.getByText(label, { selector: 'p' }).nextSibling.textContent;
  expect(tile('Buyurtmali')).toBe('2');
  expect(tile('Bugun faol')).toBe("ma'lumot yo'q");
  expect(tile('Jami foydalanuvchilar')).toBe('3');
});
