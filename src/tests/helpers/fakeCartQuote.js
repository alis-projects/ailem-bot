// A fetch stand-in for POST /api/cart/quote that prices with the real server
// rules (quoteCart from src/lib/orderPricing.js) over the given catalog, so
// page tests compare the screen with what the server would answer.
import { vi } from 'vitest';
import { quoteCart } from '../../lib/orderPricing';

export const cartQuoteAnswer = (body, products) => {
  const q = quoteCart({ lines: body.items, products, useBonusPoints: false });
  return {
    account: body.account ?? 'guest',
    lines: q.lines, subtotal: q.subtotal, delivery: q.delivery, bonus: q.bonus,
    problems: q.problems, valid: q.valid, total: q.total
  };
};

export function fakeCartQuoteFetch(getProducts) {
  return vi.fn(async (url, init) => {
    if (!String(url).endsWith('/api/cart/quote')) throw new Error(`unexpected fetch ${url}`);
    const quote = cartQuoteAnswer(JSON.parse(init.body), getProducts());
    return { ok: true, status: 200, json: async () => ({ quote }) };
  });
}
