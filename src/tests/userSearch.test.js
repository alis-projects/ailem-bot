import { describe, expect, test } from 'vitest';
import { userMatchesSearch, orderPhonesByUser } from '../utils/userSearch';

const u = { id: 'u1', name: "Dilnoza  To'xtayeva", username: 'dilnoza_t', phone: '+998901234567', telegramId: 5123456789, referralCode: 'AIL3M7K' };
const noPhone = { id: 'u2', name: 'Akmal', telegramId: '6000000001', referralCode: 'ZX12', phone: '' };

describe('Foydalanuvchilar search', () => {
  test('name: case, extra spaces and apostrophe variants do not matter', () => {
    for (const q of ['dilnoza', 'DILNOZA', '  dilnoza   toʻxtayeva ', "to’xtayeva", 'to`xtayeva dilnoza', '@dilnoza_t']) {
      expect(userMatchesSearch(u, q), q).toBe(true);
    }
    expect(userMatchesSearch(u, 'dilnoza karimova')).toBe(false);
  });

  test('phone with or without spaces, +, dashes, brackets, with or without 998', () => {
    for (const q of ['+998901234567', '998901234567', '901234567', '+998 90 123 45 67', '90 123 45 67', '(90) 123-45-67', '123 45 67']) {
      expect(userMatchesSearch(u, q), q).toBe(true);
    }
    expect(userMatchesSearch(u, '90 765 43 21')).toBe(false);
    expect(userMatchesSearch(u, '90')).toBe(false); // too short to mean a phone
  });

  test('phone from the customer\'s orders when the profile has none', () => {
    const map = orderPhonesByUser([
      { userId: 'u2', userPhone: '+998 93 555 00 11' },
      { userId: 'u2', deliveryInfo: { phone: '97 111 22 33' } },
      { userId: 'other', userPhone: '+998 90 000 00 00' }
    ]);
    const phones = [...map.get('u2')];
    expect(userMatchesSearch(noPhone, '935550011', phones)).toBe(true);
    expect(userMatchesSearch(noPhone, '+998 97 111 22 33', phones)).toBe(true);
    expect(userMatchesSearch(noPhone, '90 000 00 00', phones)).toBe(false);
  });

  test('Telegram ID, whole or part', () => {
    expect(userMatchesSearch(u, '5123456789')).toBe(true);
    expect(userMatchesSearch(u, '512345')).toBe(true);
    expect(userMatchesSearch(noPhone, '6000000001')).toBe(true);
    expect(userMatchesSearch(noPhone, '5123456789')).toBe(false);
  });

  test('referral code, any case, with spaces', () => {
    for (const q of ['AIL3M7K', 'ail3m7k', 'ail 3m7k', 'AIL3']) expect(userMatchesSearch(u, q), q).toBe(true);
    expect(userMatchesSearch(noPhone, 'zx12')).toBe(true);
    expect(userMatchesSearch(noPhone, 'AIL3M7K')).toBe(false);
  });

  test('empty query keeps everyone, even users without name or phone', () => {
    expect(userMatchesSearch({ id: 'x' }, '')).toBe(true);
    expect(userMatchesSearch({ id: 'x' }, '   ')).toBe(true);
  });
});
