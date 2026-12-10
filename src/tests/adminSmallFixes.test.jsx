// Small admin fixes (admin launch review 2026-11-30): support conversation
// list, «Ombor so'rovlari» with a removed product, Uzbek low-stock message.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({ pages: [], ranges: [], requests: [], stockSelects: [], sent: [] }));

vi.mock('../lib/supabase-server', () => ({
  createServerSupabaseClient: () => {
    const q = {
      select: () => q, order: () => q,
      range: async (a, b) => { m.ranges.push([a, b]); return { data: m.pages.slice(a, b + 1), error: null }; }
    };
    return { from: () => q };
  }
}));
vi.mock('../lib/adminAuth', () => ({ checkAdmin: async () => ({ status: 0 }) }));
vi.mock('../lib/supabase', () => {
  const q = { select: (columns) => { m.stockSelects.push(columns); return q; }, eq: () => q, order: () => q, abortSignal: () => q, then: (res) => res({ data: m.requests, error: null }) };
  return { supabase: { from: () => q, auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } } };
});
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));

import { GET as sessionsGET } from '../../app/api/support/sessions/route';
import StockRequestsSection from '../components/admin/sections/StockRequestsSection';
import { CatalogContext } from '../context/CatalogContext';

beforeEach(() => { m.pages = []; m.ranges = []; m.requests = []; m.stockSelects = []; m.sent = []; });

describe('GET /api/support/sessions', () => {
  test('reads every page; unread = user messages after the last admin reply', async () => {
    const t = (i) => new Date(Date.UTC(2026, 10, 30, 0, 0, 0) - i * 1000).toISOString();
    // newest first: session A — user, user, admin, user (2 unread); then 1500 messages of session B
    m.pages = [
      { session_id: 'A', sender: 'user', message: 'yana', created_at: t(0) },
      { session_id: 'A', sender: 'user', message: 'salom?', created_at: t(1) },
      { session_id: 'A', sender: 'admin', message: 'javob', created_at: t(2) },
      { session_id: 'A', sender: 'user', message: 'savol', created_at: t(3) },
      ...Array.from({ length: 1500 }, (_, i) => ({ session_id: i === 1499 ? 'OLD' : 'B', sender: 'user', message: `m${i}`, created_at: t(10 + i) }))
    ];
    const res = await sessionsGET(new Request('http://x/api/support/sessions'));
    const { sessions } = await res.json();
    expect(m.ranges).toEqual([[0, 999], [1000, 1999]]);
    expect(sessions.map(s => s.session_id)).toEqual(['A', 'B', 'OLD']);   // OLD was past row 1000 — dropped before
    expect(sessions[0]).toMatchObject({ unread: 2, last_message: 'yana', last_sender: 'user' });
  });
});

describe('«Ombor so\'rovlari»', () => {
  test('uses the admin catalog for products and skips requests with a missing product', async () => {
    m.requests = [
      { id: 'r1', product_id: 'p1', users: { name: 'Ali', phone: '+998900000000' }, created_at: '2026-11-30T10:00:00Z' },
      { id: 'r2', product_id: 'p2', users: null, created_at: '2026-11-30T10:00:00Z' }
    ];
    const products = [{ id: 'p1', name: 'Choyshab', price: 100000, image: '/choyshab.svg', visible: false }];
    const panel = (value) => (
      <CatalogContext.Provider value={value}><StockRequestsSection /></CatalogContext.Provider>
    );
    let view;
    await act(async () => { view = render(panel({ products: [], loading: true })); });
    expect(screen.queryByText("Zaxira so'rovlari yo'q")).toBeNull();

    view.rerender(panel({ products, loading: false }));
    expect(m.stockSelects).toHaveLength(1);
    expect(m.stockSelects[0]).toContain('users:user_id');
    expect(m.stockSelects[0]).not.toMatch(/products|\*/);
    expect(screen.getByText('Choyshab')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Choyshab' })).toHaveAttribute('src', '/choyshab.svg');
    expect(screen.getByText(/100\s000/)).toBeInTheDocument();
    expect(screen.getByText('1 ta kutayotgan mijoz')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: "Mijozlarni ko'rish" }));
    expect(screen.getByText('Ali')).toBeInTheDocument();
    expect(screen.getByText('+998900000000')).toBeInTheDocument();
  });
});

test('low-stock summary: Uzbek text, product names escaped for Telegram HTML', async () => {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_ADMIN_CHAT_ID', '123');
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  const tg = await import('../services/telegram');
  const none = await tg.notifyAdminLowStockSummary([], []);
  expect(none).toEqual({ success: false, error: "Tugagan yoki kam qolgan mahsulot yo'q — xabar yuborilmadi" });
  await tg.notifyAdminLowStockSummary([{ name: 'Sochiq <A&B>', stock: 3 }], [{ name: 'Choyshab' }]);
  const body = JSON.parse(fetchSpy.mock.calls.at(-1)[1].body);
  const text = body.text || body.message || JSON.stringify(body);
  expect(text).toContain('Sochiq &lt;A&amp;B&gt; — 3 dona');
  expect(text).toContain('Tugagan (1)');
  expect(text).not.toMatch(/Low Stock|OUT OF STOCK|Please/);
  fetchSpy.mockRestore();
  vi.unstubAllEnvs();
});

test('sale timer end is Tashkent time; unreadable date counts as ended, not NaN', async () => {
  const { calculateTimeRemaining, parseSaleEnd } = await import('../utils/helpers');
  expect(new Date(parseSaleEnd('2026-12-31 23:59:00')).toISOString()).toBe('2026-12-31T18:59:00.000Z');
  expect(calculateTimeRemaining('2026-12-31 23:59:00', Date.parse('2026-12-31T18:58:00Z'))).toMatchObject({ days: 0, hours: 0, minutes: 1, expired: false });
  for (const bad of ['', ':00', 'abc', null]) expect(calculateTimeRemaining(bad).expired, String(bad)).toBe(true);
});

test('back-in-stock: which waiting requests a restock answers', async () => {
  const { subscriptionMatches } = await import('../services/api');
  const row = (variant_color, variant_size) => ({ variant_color, variant_size });
  // product without variants: everyone waiting
  expect(subscriptionMatches(row('Oq', '1,5'))).toBe(true);
  // variant Oq / 1,5
  expect(subscriptionMatches(row('Oq', '1,5'), 'Oq', '1,5')).toBe(true);
  expect(subscriptionMatches(row(' oq ', '1,5'), 'Oq', '1,5')).toBe(true);
  expect(subscriptionMatches(row('Oq', '2'), 'Oq', '1,5')).toBe(false);
  expect(subscriptionMatches(row(null, null), 'Oq', '1,5')).toBe(true);     // asked for the product
  // a variant without a size (was variant_size=eq.undefined → nobody)
  expect(subscriptionMatches(row('Oq', null), 'Oq', undefined)).toBe(true);
  expect(subscriptionMatches(row("Ko'k", null), 'Oq', undefined)).toBe(false);
});

test('journal entity filter offers every entity the admin panel writes', async () => {
  const { AUDIT_ACTIONS, formatAuditAction } = await import('../services/auditLog');
  const { AUDIT_ENTITY_LABELS } = await import('../utils/auditDisplay');
  const prefixes = [...new Set(Object.values(AUDIT_ACTIONS).map(a => a.split('.')[0]))];
  for (const p of ['walk_in', 'shipping_rate', 'pickup_point', 'order']) expect(prefixes).toContain(p);
  expect(AUDIT_ENTITY_LABELS.walk_in).toBe("Do'kon mijozi");
  for (const a of ['walk_in.update', 'walk_in.delete', 'order.stock_return', 'pickup_point.deactivate']) expect(formatAuditAction(a)).not.toBe(a);
});
