import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { ordersByUser, customersWithOrders, userCsvRows, USER_CSV_COLUMNS, safeCell, ACTIVE_TODAY_UNKNOWN } from '../utils/userStats';
import { arrayToCSV } from '../utils/csvExport';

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

describe('users CSV', () => {
  const rows = userCsvRows(users, ordersByUser(orders));
  const csv = arrayToCSV(rows, USER_CSV_COLUMNS);
  const lines = csv.split('\r\n');
  const cells = (line) => line.split('";"').map(c => c.replace(/^"|"$/g, '').replace(/""/g, '"'));

  test('header and every row have the same columns; headers match the values', () => {
    const header = cells(lines[0]);
    expect(header).toEqual(['ID', 'Ism', 'Foydalanuvchi nomi', 'Telegram ID', 'Telefon (profil)', 'Telefon (buyurtmalardan)', 'Rol', 'Bonus ballari', 'Taklif kodi', 'Kim taklif qilgan', 'Takliflar soni', 'Buyurtmalar soni', "Qo'shilgan sana (Toshkent)"]);
    for (const l of lines.slice(1)) expect(cells(l)).toHaveLength(header.length);
    const r1 = Object.fromEntries(header.map((h, i) => [h, cells(lines[1])[i]]));
    expect(r1).toMatchObject({ ID: 'u1', Ism: 'Oʻgʻiloy Toʻxtayeva', 'Telegram ID': '5001', 'Telefon (profil)': '', 'Telefon (buyurtmalardan)': '+998 93 111 22 33', Rol: 'Mijoz', 'Bonus ballari': '1200', 'Taklif kodi': 'AB12', 'Takliflar soni': '2', 'Buyurtmalar soni': '2', "Qo'shilgan sana (Toshkent)": '21.11.2026' });
    const r2 = Object.fromEntries(header.map((h, i) => [h, cells(lines[2])[i]]));
    expect(r2).toMatchObject({ Ism: 'Shahzod "Shoh" G‘ulomov', 'Telefon (profil)': '+998901234567', Rol: 'Kassir', 'Kim taklif qilgan': 'AB12', 'Buyurtmalar soni': '1' });
  });

  test('Uzbek letters survive as UTF-8 (ʻ ‘ and Cyrillic) and quotes are escaped', () => {
    const bytes = new TextEncoder().encode(csv);
    const back = new TextDecoder('utf-8').decode(bytes);
    expect(back).toContain('Oʻgʻiloy Toʻxtayeva');
    expect(back).toContain('"Shahzod ""Shoh"" G‘ulomov"');
    expect(safeCell('Мадина Юлдашева')).toBe('Мадина Юлдашева');
  });

  test('formula injection is neutralised, phone numbers are not touched', () => {
    expect(safeCell('=HYPERLINK("http://x")')).toBe('\'=HYPERLINK("http://x")');
    expect(safeCell('@evil')).toBe("'@evil");
    expect(safeCell('-1+2')).toBe("'-1+2");
    expect(safeCell('+cmd|x')).toBe("'+cmd|x");
    expect(safeCell('+998901234567')).toBe('+998901234567');
    expect(rows[2].name.startsWith("'=")).toBe(true);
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
