// Synthetic customers for the users export checks — made-up values only,
// no real customer data.
import { ordersByUser } from '../../utils/userStats';
import { userExportRows } from '../../utils/export/userExport';

export const users = [
  { id: 'u1', name: "Oʻgʻiloy Toʻxtayeva", username: 'ogiloy', telegramId: 5001, phone: '', role: 'customer', bonusPoints: 1200, referralCode: 'AB12', referredBy: null, referrals: 2, createdAt: '2026-11-20T19:30:00Z' },
  { id: 'u2', name: 'Shahzod "Shoh" G‘ulomov', username: '', telegramId: 5002, phone: '+998901234567', role: 'cashier', bonusPoints: 0, referralCode: 'CD34', referredBy: 'AB12', referrals: 0, createdAt: '2026-01-05T10:00:00Z' },
  { id: 'u3', name: '=HYPERLINK("http://x")', username: '@evil', telegramId: 5003, phone: null, role: 'customer', bonusPoints: 50, referralCode: '-1+2', referrals: 0, createdAt: '2026-11-01T00:00:00Z' }
];
export const orders = [
  { userId: 'u1', userPhone: '+998 93 111 22 33' },
  { userId: 'u1', deliveryInfo: { phone: '+998 93 111 22 33' } },
  { userId: 'u2', userPhone: '+998901234567' },
  { userId: 'not-in-list', userPhone: '+998 90 000 00 00' }
];

// values a customer can type
export const NASTY = [
  '=1+1', '  =1+1', ' =SUM(A1:A9)', '​@cmd', '+ =x', '+cmd|x', ' +cmd', '-2+3', ' -2+3', '@evil',
  '=HYPERLINK("http://x","bos")', '\t=1', "'quoted", 'a;b,c', 'two\nlines', 'cr\r\nlf', '0012', '007', '1E5', '12-03', '1/2',
  'TRUE', '  lead and trail  ', '_x0041_ literal', 'ctrl\u0001char', '<b>&amp;</b>',
  'Oʻgʻiloy Toʻxtayeva', 'Мадина "Юлдашева"', '😀'.repeat(200), 'x'.repeat(600)
];
export const PHONES = ['+998901234567', '+998 90 123 45 67', '  +998 (90) 123-45-67 ', '90 123 45 67', '998901234567', '0090 123 45 67', '+998901234567 / +998935550011'];
// IDs / Telegram IDs that a number conversion would break
export const IDS = ['0012345', '000', '12345678901234567890', '1E5', '00998901234567'];

export function synthetic() {
  const synth = [
    ...users,
    ...NASTY.map((v, i) => ({
      id: `${IDS[i % IDS.length]}-${i}`, name: v, username: v, telegramId: i < IDS.length ? IDS[i] : 7000000000 + i,
      phone: PHONES[i % PHONES.length], referralCode: v, referredBy: v, bonusPoints: i * 1000 + 0.5 * (i % 2),
      referrals: i, createdAt: '2026-11-28T20:30:00Z'
    }))
  ];
  const synthOrders = [...orders, ...PHONES.map((p, i) => ({ userId: `${IDS[i % IDS.length]}-${i}`, deliveryInfo: { phone: p } }))];
  return { synth, rows: userExportRows(synth, ordersByUser(synthOrders)) };
}
