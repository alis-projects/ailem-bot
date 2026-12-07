// «Audit tarixi» rows: Uzbek action names, customer name next to the entry
// (ID when no name), manual bonus adjustment reason visible in the row.
// «Foydalanuvchilar» card: no Email field.
import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { auditEntryView, formatAuditEntity } from '../utils/auditDisplay';

const m = vi.hoisted(() => ({ getAll: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../services/auditLog', async (orig) => {
  const real = await orig();
  return { ...real, auditLogsAPI: { getAll: m.getAll } };
});
vi.mock('../context/ToastContext', () => ({ useToast: () => m.toast }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => async () => true }));
vi.mock('../components/admin/sections/UserBonusCard', () => ({ default: () => null }));
import { AUDIT_ACTIONS, formatAuditAction } from '../services/auditLog';
import { AdminContext } from '../context/AdminContext';
import AuditLogsSection from '../components/admin/sections/AuditLogsSection';
import UsersSection from '../components/admin/sections/UsersSection';

const U1 = '11111111-aaaa-4bbb-8ccc-000000000001';
const U2 = '22222222-aaaa-4bbb-8ccc-000000000002';
const U3 = '33333333-aaaa-4bbb-8ccc-000000000003';

// entries as the database writes them (admin_adjust_bonus, users_role_audit)
const bonusEntry = (id, userId, delta, reason, oldB = 1000) => ({
  id, created_at: '2026-11-29T10:00:00Z', action: 'user.bonus_adjust', entity_type: 'user', entity_id: userId, admin_email: 'admin@x',
  old_data: JSON.stringify({ bonus_points: oldB }), new_data: JSON.stringify({ bonus_points: oldB + delta }),
  metadata: JSON.stringify({ delta, reason, via: 'admin_adjust_bonus' })
});
const roleEntry = (id, userId, from, to, userName) => ({
  id, created_at: '2026-11-29T11:00:00Z', action: 'user.update', entity_type: 'user', entity_id: userId, admin_email: 'admin@x',
  old_data: JSON.stringify({ role: from }), new_data: JSON.stringify({ role: to }),
  metadata: JSON.stringify(userName ? { userName, via: 'admin_set_user_role' } : { via: 'direct' })
});
const productEntry = { id: 9, created_at: '2026-11-29T12:00:00Z', action: 'product.update', entity_type: 'product', entity_id: 'p-123456789', admin_email: 'admin@x', metadata: JSON.stringify({ name: 'Choyshab' }) };

describe('labels', () => {
  test('every action has an Uzbek name (no English left)', () => {
    for (const a of Object.values(AUDIT_ACTIONS)) {
      const label = formatAuditAction(a);
      expect(label, a).not.toBe(a);
      expect(label, a).not.toMatch(/\b(Created|Updated|Deleted|Adjusted|Marked|Toggled|Approved|Rejected|Moderated|Bulk|product|order|user)\b/);
    }
    expect(formatAuditAction('user.bonus_adjust')).toBe("Bonus ballari qo'lda o'zgartirildi");
    expect(formatAuditAction('user.update')).toBe("Mijoz ma'lumoti o'zgartirildi");
    expect(formatAuditAction('something.new')).toBe('something.new');
    expect(formatAuditEntity('user')).toBe('Mijoz');
    expect(formatAuditEntity('shipping_rate')).toBe('Yetkazib berish narxi');
  });
});

describe('auditEntryView', () => {
  const users = new Map([[U1, { id: U1, name: 'Oʻgʻiloy Toʻxtayeva' }]]);
  test('bonus adjustment: change, balance and reason; name from the user list', () => {
    const v = auditEntryView(bonusEntry(1, U1, 1500, 'Kompensatsiya: kechikkan yetkazish'), users);
    expect(v.name).toBe('Oʻgʻiloy Toʻxtayeva');
    expect(v.shortId).toBe('11111111');
    expect(v.details).toEqual([
      { key: 'change', text: '+1 500 ball (1 000 → 2 500)' },
      { key: 'reason', label: 'Sabab', text: 'Kompensatsiya: kechikkan yetkazish' }
    ]);
    expect(auditEntryView(bonusEntry(2, U1, -500, null, 2500), users).details).toEqual([
      { key: 'change', text: '−500 ball (2 500 → 2 000)' },
      { key: 'reason', label: 'Sabab', text: "ko'rsatilmagan" }
    ]);
  });
  test('role change: name from the entry itself, else from the list, else none (ID stays)', () => {
    expect(auditEntryView(roleEntry(3, U2, 'customer', 'cashier', 'Мадина'), users)).toMatchObject({
      name: 'Мадина', details: [{ key: 'role', label: 'Rol', text: 'Mijoz → Kassir' }]
    });
    expect(auditEntryView(roleEntry(4, U1, 'cashier', null), users).name).toBe('Oʻgʻiloy Toʻxtayeva');
    expect(auditEntryView(roleEntry(4, U3, 'cashier', null), users)).toMatchObject({ name: null, shortId: '33333333' });
    expect(auditEntryView(roleEntry(4, U3, 'cashier', null), undefined).name).toBe(null);
  });
  test('broken or empty JSON does not throw', () => {
    const v = auditEntryView({ action: 'user.bonus_adjust', entity_type: 'user', entity_id: U3, metadata: '{oops', old_data: null, new_data: '' }, users);
    expect(v.name).toBe(null);
    expect(v.details).toEqual([{ key: 'reason', label: 'Sabab', text: "ko'rsatilmagan" }]);
  });
});

describe('AuditLogsSection rows', () => {
  beforeEach(() => m.getAll.mockReset());
  const users = [{ id: U1, name: 'Oʻgʻiloy Toʻxtayeva' }];
  const evil = '<img src=x onerror=alert(1)> =1+1';

  async function show(rows, ctx = { users }) {
    m.getAll.mockResolvedValue({ data: rows, count: rows.length });
    await act(async () => { render(<AdminContext.Provider value={ctx}><AuditLogsSection /></AdminContext.Provider>); });
    return screen.getAllByRole('row').slice(1);
  }

  test('Uzbek action, customer name next to the entry, reason visible without expanding', async () => {
    const [r1, r2, r3, r4] = await show([bonusEntry(1, U1, 1500, 'Kompensatsiya'), roleEntry(2, U2, 'customer', 'cashier', 'Мадина'), bonusEntry(3, U3, -200, evil), productEntry]);
    expect(within(r1).getByText("Bonus ballari qo'lda o'zgartirildi")).toBeTruthy();
    expect(r1.querySelector('[data-entity-name]').textContent).toBe('Oʻgʻiloy Toʻxtayeva');
    expect(r1.querySelector('[data-entity]').textContent).toBe('MijozOʻgʻiloy Toʻxtayeva#11111111');
    expect(r1.querySelector('[data-detail="change"]').textContent).toBe('+1 500 ball (1 000 → 2 500)');
    expect(r1.querySelector('[data-detail="reason"]').textContent).toBe('Sabab: Kompensatsiya');
    expect(r2.querySelector('[data-entity-name]').textContent).toBe('Мадина');
    expect(r2.querySelector('[data-detail="role"]').textContent).toBe('Rol: Mijoz → Kassir');
    // no name known → ID only; the reason is plain text, not HTML
    expect(r3.querySelector('[data-entity-name]')).toBeNull();
    expect(r3.querySelector('[data-entity]').textContent).toBe('Mijoz#33333333');
    expect(r3.querySelector('[data-detail="reason"]').textContent).toBe(`Sabab: ${evil}`);
    expect(r3.querySelector('img')).toBeNull();
    expect(r4.querySelector('[data-entity]').textContent).toBe('MahsulotChoyshab#p-123456');
    expect(document.body.textContent).not.toMatch(/Adjusted|Updated user|Updated product/);
  });

  test('without the admin user list (not loaded yet) the ID is shown', async () => {
    const [r1] = await show([bonusEntry(1, U1, 100, 'x')], {});
    expect(r1.querySelector('[data-entity-name]')).toBeNull();
    expect(r1.querySelector('[data-entity]').textContent).toBe('Mijoz#11111111');
  });
});

test('«Foydalanuvchilar» card has no Email field; phone stays', () => {
  const users = [{ id: U1, name: 'Oʻgʻiloy Toʻxtayeva', role: 'customer', telegramId: 5001, phone: '+998 90 123 45 67', referralCode: 'AB12', createdAt: '2026-11-20T10:00:00Z' }];
  render(<AdminContext.Provider value={{ users, orders: [], updateUserBonusPoints: vi.fn(), updateUserRole: vi.fn() }}><UsersSection /></AdminContext.Provider>);
  expect(screen.queryByText('Email')).toBeNull();
  expect(screen.getByText('Telefon')).toBeTruthy();
  expect(screen.getByText('+998 90 123 45 67')).toBeTruthy();
});

describe('delivery entries (add-delivery-admin-rpcs.sql)', () => {
  test('rate update shows the price change; delete shows points left without a price', () => {
    const v = auditEntryView({ action: 'shipping_rate.update', entity_type: 'shipping_rate', entity_id: 'r1',
      old_data: JSON.stringify({ first_kg: 21000, additional_kg: 5000 }), new_data: JSON.stringify({ first_kg: 23000, additional_kg: 5000 }),
      metadata: JSON.stringify({ name: 'UzPost — Toshkent' }) });
    expect(v.name).toBe('UzPost — Toshkent');
    expect(v.details).toEqual([{ key: 'price', label: 'Narx', text: "21 000 + 5 000/kg so'm → 23 000 + 5 000/kg so'm" }]);
    const d = auditEntryView({ action: 'shipping_rate.delete', entity_type: 'shipping_rate', entity_id: 'r1',
      old_data: JSON.stringify({ first_kg: 21000, additional_kg: 0 }), metadata: JSON.stringify({ pointsWithoutRate: 2 }) });
    expect(d.details.map(x => x.text)).toEqual(["21 000 + 0/kg so'm", '2']);
  });
  test('point without a price is marked', () => {
    const v = auditEntryView({ action: 'pickup_point.create', entity_type: 'pickup_point', entity_id: 'p', metadata: JSON.stringify({ name: 'UzPost — X, P', hasRate: false }) });
    expect(v.details[0].text).toBe("bu kuryer va viloyat uchun narx yo'q");
  });
});

test('order.stock_return: the stock outcome is its own entry', () => {
  const v = auditEntryView({ action: 'order.stock_return', entity_type: 'order', entity_id: 'o1',
    metadata: JSON.stringify({ result: 'partly_returned', name: 'RC-1', step: 'refund', source: 'payme:tx',
      stock_missed: [{ name: 'Choyshab', color: 'Qora', size: '2', quantity: 3, reason: 'variant not found' }] }) });
  expect(v.name).toBe('RC-1');
  expect(v.details.map(d => `${d.label}: ${d.text}`)).toEqual([
    'Ombor: qisman qaytarildi', 'Bosqich: Payme orqali pul qaytarildi', "Qaytarilmagan: Choyshab, Qora / 2 × 3 (variant o'chirilgan)"
  ]);
});
