// Synthetic reviews for the «Sharhlar» export tests and the Excel check.
// Same hostile values as the audit (item 8) plus a few more; no real data.

export const NASTY = [
  '=1+1',
  '  =1+1',
  '+cmd|x',
  '-2+3',
  '@SUM(A1)',
  '=HYPERLINK("http://x";"bos")',
  "ikki  bo'shliq   bor",
  "qator\nko'chishi",
  'Мадина "Юлдашева"',
  'Oʻgʻiloy Toʻxtayeva',
  '0012',
  '  bosh va oxir  ',
  "uch\n\nqator, vergul; nuqta-vergul",
  '\tTab bilan',
  'CRLF\r\nqator',
  '_x0041_ literal'
];

const ORDER_IDS = ['00f1c2d3-0000-4000-8000-000000000001', 'ORD-0012-old-format'];

export const orders = [
  { id: ORDER_IDS[0], orderNumber: 'ORD-1795614637824-38' },
  { id: ORDER_IDS[1], order_number: 'ORD-0012' }
];

// createdAt: 19:30 UTC on 20.11 is 00:30 on 21.11 in Tashkent (UTC+5)
export const reviews = NASTY.map((v, i) => ({
  id: `0000000${i}-rv00-4000-8000-${String(i).padStart(12, '0')}`,
  productId: `00${i}a14b1f49-dcdf-4061-b73f-efd0beddc017`.slice(0, 36),
  productName: i % 3 === 0 ? v : 'Choyshab 1,5',
  userId: i % 4 === 0 ? `00${i}` : `0b0c0d0e-0000-4000-8000-${String(i).padStart(12, '0')}`,
  userName: v,
  orderId: i % 5 === 4 ? null : ORDER_IDS[i % 2],
  rating: (i % 5) + 1,
  comment: v,
  images: i % 3 === 0 ? ['/api/review-photos/a', '/api/review-photos/b'] : [],
  verified: i % 2 === 0,
  approved: i % 3 !== 1,
  createdAt: i === 0 ? '2026-11-20T19:30:00Z' : `2026-11-${String(10 + i).padStart(2, '0')}T0${i % 10}:05:00.000Z`
}));
