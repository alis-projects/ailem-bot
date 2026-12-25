// @vitest-environment node
// Manual approval of unpaid orders (supabase-migrations/guard-unpaid-order-approval.sql)
// against a REAL local Supabase stack plus the running local app for Payme
// notifications. Same LOCAL_* variables as adminApprove.localdb.test.js.
import crypto from 'crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createClient } from '@supabase/supabase-js';

const env = {
  app: process.env.LOCAL_APP_URL,
  url: process.env.LOCAL_DB_URL,
  anon: process.env.LOCAL_DB_ANON_KEY,
  service: process.env.LOCAL_DB_SERVICE_ROLE_KEY,
  payme: process.env.LOCAL_PAYME_KEY,
  adminEmail: process.env.LOCAL_ADMIN_EMAIL,
  adminPassword: process.env.LOCAL_ADMIN_PASSWORD
};
const enabled = Object.values(env).every(Boolean);
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
if (enabled && (!LOCAL.test(env.app) || !LOCAL.test(env.url))) throw new Error('unpaidApproval.localdb: refusing non-local URLs');

describe.skipIf(!enabled)('local stack: approving unpaid orders', () => {
  const tag = `unpaid-${Date.now()}`;
  const REASON = "Naqd to'landi";
  const orderIds = [];
  let service, anon, admin, buyerId, referrerId, productId, variantId, pct;
  let client = 0;

  const row = async (id) => (await service.from('orders').select('*').eq('id', id).single()).data;
  const balance = async (id) => (await service.from('users').select('bonus_points').eq('id', id).single()).data.bonus_points;
  const stock = async () => (await service.from('products').select('stock').eq('id', productId).single()).data.stock;
  const rpc = async (name, args, by = admin) => {
    const { data, error } = await by.rpc(name, args);
    if (error) throw error;
    return data;
  };
  const approve = (o, reason = REASON) => rpc('admin_approve_order', { p_ref: o.n, p_reason: reason });
  const undo = (o, reason = 'Pul tushmagan') => rpc('admin_undo_approval', { p_ref: o.n, p_reason: reason });
  const journal = async (o, action) => (await service.from('audit_logs').select('*').eq('entity_id', o.id).eq('action', action)).data;
  const payme = async (method, params) => (await fetch(`${env.app}/api/payme-webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.67.0.${++client % 250}`, Authorization: `Basic ${Buffer.from(`Paycom:${env.payme}`).toString('base64')}` },
    body: JSON.stringify({ id: 1, method, params })
  })).json();
  const openPayment = async (o) => {
    const r = await payme('CreateTransaction', { id: `${o.n}-tx`, time: Date.now(), amount: o.total * 100, account: { order_id: o.payme } });
    expect(r.result?.state).toBe(1);
    return `${o.n}-tx`;
  };
  const make = async ({ quantity = 1, points = 0, items } = {}) => {
    const o = { id: crypto.randomUUID(), n: `${tag}-${orderIds.length + 1}`, payme: `${Date.now()}${String(orderIds.length).padStart(3, '0')}`, total: 50000 * quantity - points };
    orderIds.push(o.id);
    const data = await rpc('create_customer_order', { p_order: {
      id: o.id, order_number: o.n, user_id: buyerId, user_name: 'Unpaid Test', user_phone: '+998900000000',
      items: items || [{ productId, quantity }], delivery_info: { type: 'self_pickup' }, subtotal: 50000 * quantity, delivery_fee: 0,
      bonus_points_used: points, bonus_discount: points, total: o.total, status: 'pending', payme_order_id: o.payme
    } }, service);
    expect(data.result).toBe('created');
    return o;
  };
  const state = async (o) => {
    const r = await row(o.id);
    return { status: r.status, fulfilled: r.fulfilled_at !== null, payme: r.payme_state, stock: await stock(), buyer: await balance(buyerId), referrer: await balance(referrerId) };
  };

  beforeAll(async () => {
    const opts = { auth: { persistSession: false } };
    service = createClient(env.url, env.service, opts);
    anon = createClient(env.url, env.anon, opts);
    admin = createClient(env.url, env.anon, opts);
    const { error } = await admin.auth.signInWithPassword({ email: env.adminEmail, password: env.adminPassword });
    if (error) throw error;
    const ins = async (t, r) => { const res = await service.from(t).insert(r).select('id').single(); if (res.error) throw new Error(`${t}: ${res.error.message}`); return res.data.id; };
    const tg = () => String(9_600_000_000 + crypto.randomInt(99_999_999));
    referrerId = await ins('users', { name: 'Unpaid Referrer', telegram_id: tg(), referral_code: `${tag}-r`, bonus_points: 0 });
    buyerId = await ins('users', { name: 'Unpaid Buyer', telegram_id: tg(), referral_code: `${tag}-b`, referred_by: `${tag}-r`, bonus_points: 5000 });
    const { data: cat } = await service.from('categories').select('name').limit(1).single();
    const base = { price: 50000, image: `${env.url}/x.svg`, category_name: cat.name, visible: true };
    productId = await ins('products', { ...base, name: `${tag} simple`, stock: 20, variants: [] });
    variantId = await ins('products', { ...base, name: `${tag} variant`, stock: 3, variants: [{ color: 'Oq', size: 'Katta', price: 50000, stock: 3 }] });
    const { data: s } = await service.from('app_settings').select('bonus_config').eq('id', 1).single();
    pct = { buyer: Number(s.bonus_config?.purchaseBonus ?? 1), referrer: Number(s.bonus_config?.referralCommission ?? 3) };
  });

  afterAll(async () => {
    if (!service) return;
    await admin?.auth.signOut().catch(() => {});
    await service.from('orders').delete().in('id', orderIds);
    await service.from('products').delete().in('id', [productId, variantId].filter(Boolean));
    await service.from('users').delete().in('id', [buyerId, referrerId].filter(Boolean));
  });

  test('while a Payme payment is open approval is refused, whatever the reason; the payment then goes through', async () => {
    const o = await make();
    const tx = await openPayment(o);
    const before = await state(o);
    expect(await approve(o)).toEqual({ result: 'payment_open', status: 'pending' });
    expect(await approve(o, null)).toEqual({ result: 'payment_open', status: 'pending' });
    expect(await state(o)).toEqual(before);
    expect((await payme('PerformTransaction', { id: tx })).result?.state).toBe(2);
    expect(await row(o.id)).toMatchObject({ status: 'approved', payme_state: 2 });
    expect((await approve(o)).result).toBe('already_fulfilled');
  });

  test('approval and payment at the same moment: the payment always wins', async () => {
    for (let i = 0; i < 8; i++) {
      const o = await make();
      const tx = await openPayment(o);
      const [a, p] = await Promise.all([approve(o), payme('PerformTransaction', { id: tx })]);
      expect(['payment_open', 'already_fulfilled']).toContain(a.result);
      expect(p.result?.state).toBe(2);
    }
  });

  test('a payment left open and marked for review can be approved after a check in the Payme cabinet', async () => {
    const o = await make();
    const tx = await openPayment(o);
    await service.from('orders').update({ payme_review_required_at: new Date().toISOString() }).eq('id', o.id);
    expect((await approve(o, '')).result).toBe('reason_required');
    expect((await approve(o)).result).toBe('approved');
    // mistaken: undone, and a late Payme message can neither take the money nor revive the order
    const stockApproved = await stock();
    expect((await undo(o)).result).toBe('undone');
    expect((await payme('PerformTransaction', { id: tx })).error?.code).toBe(-31008);
    expect((await payme('CancelTransaction', { id: tx, reason: 4 })).result?.state).toBe(-1);
    expect(await row(o.id)).toMatchObject({ status: 'rejected' });
    expect(await stock()).toBe(stockApproved + 1);
  });

  test('without a payment a reason is required and is written to the journal', async () => {
    const o = await make();
    const before = await state(o);
    expect(await rpc('admin_approve_order', { p_ref: o.n })).toEqual({ result: 'reason_required', status: 'pending' });   // the old app
    expect((await approve(o, '  ab  ')).result).toBe('reason_required');
    expect(await state(o)).toEqual(before);
    expect(await journal(o, 'order.approve')).toEqual([]);
    expect((await approve(o, `  ${REASON}  `)).result).toBe('approved');
    const [entry, ...more] = await journal(o, 'order.approve');
    expect(more).toEqual([]);
    expect(JSON.parse(entry.metadata)).toMatchObject({ reason: REASON, order_number: o.n });
    expect(entry.admin_email).toBe(env.adminEmail);
  });

  test('undo gives back stock, spent and earned bonuses and the commission, exactly once', async () => {
    // the buyer's first purchase, so the referrer earns too
    const [u] = (await service.from('users').insert({ name: 'First Buyer', telegram_id: String(9_700_000_000 + crypto.randomInt(99_999_999)), referral_code: `${tag}-f`, referred_by: `${tag}-r`, bonus_points: 4000 }).select('id')).data;
    const saved = buyerId;
    buyerId = u.id;
    try {
      const fresh = { stock: await stock(), buyer: 4000, referrer: await balance(referrerId) };
      const o = await make({ quantity: 2, points: 4000 });
      expect((await approve(o)).result).toBe('approved');
      expect(await state(o)).toMatchObject({
        status: 'approved', stock: fresh.stock - 2, buyer: Math.round(96000 * pct.buyer / 100), referrer: fresh.referrer + Math.round(96000 * pct.referrer / 100)
      });
      const results = await Promise.all(Array.from({ length: 5 }, () => undo(o)));
      expect(results.map(r => r.result).sort()).toEqual(['already_undone', 'already_undone', 'already_undone', 'already_undone', 'undone']);
      expect(await state(o)).toMatchObject({ status: 'rejected', ...fresh });
      expect((await service.from('users').select('total_orders').eq('id', buyerId).single()).data.total_orders).toBe(0);
      const { refund } = await row(o.id);
      expect(refund).toMatchObject({ kind: 'approval_undone', stock: 'returned', bonus_returned: 4000, needs_reconciliation: false });
      // the customer can read this record: neither the reason nor the admin is in it
      const me = (await admin.auth.getUser()).data.user.id;
      expect(JSON.stringify(refund)).not.toMatch(new RegExp(`Pul tushmagan|${me}`));
      const undone = await journal(o, 'order.approve_undo');
      expect(undone).toHaveLength(1);
      expect(JSON.parse(undone[0].metadata)).toMatchObject({ reason: 'Pul tushmagan', approved_by: `admin:${me}` });
      expect((await approve(o)).result).toBe('not_pending');
      // the undone order does not count as the first purchase
      const next = await make();
      await approve(next);
      expect(await balance(referrerId)).toBe(fresh.referrer + Math.round(50000 * pct.referrer / 100));
    } finally {
      await service.from('orders').delete().eq('user_id', buyerId);
      await service.from('users').delete().eq('id', buyerId);
      buyerId = saved;
    }
  });

  describe('an order from before the bonus reservation: points are taken at approval', () => {
    // A direct insert leaves bonus_reservation NULL and the balance untouched
    const makeOld = async (used, before) => {
      await service.from('users').update({ bonus_points: before }).eq('id', buyerId);
      const o = { id: crypto.randomUUID(), n: `${tag}-old-${orderIds.length + 1}` };
      orderIds.push(o.id);
      const { error } = await service.from('orders').insert({
        id: o.id, order_number: o.n, user_id: buyerId, user_name: 'Unpaid Test', user_phone: '+998900000000', items: [{ productId, quantity: 1 }], delivery_info: { type: 'self_pickup' },
        subtotal: 50000, delivery_fee: 0, bonus_points_used: used, bonus_discount: used, total: 50000 - used, status: 'pending'
      });
      if (error) throw error;
      expect((await row(o.id)).bonus_reservation).toBeNull();
      return o;
    };
    const history = async (o) => (await service.from('bonus_history').select('kind, amount').eq('order_id', o.id).in('kind', ['bonus_reserved', 'refund_returned']).order('id')).data;
    afterAll(() => service.from('users').update({ bonus_points: 5000 }).eq('id', buyerId));

    test.each([
      ['the whole amount', 100, 700, 100],
      ['only what was on the balance', 100, 30, 30],
      ['nothing, when the balance was empty', 100, 0, 0]
    ])('undo returns %s, once', async (_name, used, before, taken) => {
      const o = await makeOld(used, before);
      expect((await approve(o)).result).toBe('approved');
      const { bonus_earned: earned } = await row(o.id);
      expect(await balance(buyerId)).toBe(before - taken + earned);
      const results = await Promise.all([undo(o), undo(o), undo(o)]);
      expect(results.filter(r => r.result === 'undone')).toHaveLength(1);
      expect(await balance(buyerId)).toBe(before);
      expect((await row(o.id)).refund).toMatchObject({ bonus_returned: taken, needs_reconciliation: false, reconcile: [] });
      expect(await history(o)).toEqual(taken ? [{ kind: 'bonus_reserved', amount: taken }, { kind: 'refund_returned', amount: taken }] : []);
    });

    test('approved before this migration: the amount is unknown, so nothing is guessed and a check is asked for', async () => {
      const o = await makeOld(100, 700);
      await approve(o);
      await service.from('orders').update({ approval_bonus_deducted: null }).eq('id', o.id);
      const result = await undo(o);
      expect(result.refund).toMatchObject({ bonus_returned: 0, needs_reconciliation: true, reconcile: ['bonus_used_unconfirmed'] });
      expect(await balance(buyerId)).toBe(600);
      expect(await undo(o)).toMatchObject({ result: 'already_undone', refund: { needs_reconciliation: true } });
    });
  });

  test('undo returns the chosen variant', async () => {
    const variant = async () => (await service.from('products').select('variants').eq('id', variantId).single()).data.variants[0].stock;
    const o = await make({ quantity: 2, items: [{ productId: variantId, color: 'Oq', size: 'Katta', quantity: 2 }] });
    await approve(o);
    expect(await variant()).toBe(1);
    expect((await undo(o)).result).toBe('undone');
    expect(await variant()).toBe(3);
  });

  test('undo is refused for a paid, shipped or pending order and without a reason; nothing changes', async () => {
    const paid = await make();
    await payme('PerformTransaction', { id: await openPayment(paid) });
    const shipped = await make();
    await approve(shipped);
    await rpc('admin_set_order_status', { p_ref: shipped.n, p_expected: 'approved', p_status: 'shipped' });
    const pending = await make();
    const manual = await make();
    await approve(manual);
    for (const [o, reason, expected] of [
      [paid, 'Pul tushmagan', { result: 'not_manual', status: 'approved' }],
      [shipped, 'Pul tushmagan', { result: 'not_approved', status: 'shipped' }],
      [pending, 'Pul tushmagan', { result: 'not_approved', status: 'pending' }],
      [manual, ' a ', { result: 'reason_required', status: 'approved' }]
    ]) {
      const before = await state(o);
      expect(await undo(o, reason)).toEqual(expected);
      expect(await state(o)).toEqual(before);
    }
    expect((await rpc('admin_undo_approval', { p_ref: 'no-such-order', p_reason: 'Pul tushmagan' })).result).toBe('not_found');
  });

  test('undo and «Jo\'natildi» at the same moment: only one of them happens', async () => {
    for (let i = 0; i < 6; i++) {
      const o = await make();
      await approve(o);
      const [u, s] = await Promise.all([undo(o), rpc('admin_set_order_status', { p_ref: o.n, p_expected: 'approved', p_status: 'shipped' })]);
      expect([u.result === 'undone', s.result === 'ok'].filter(Boolean)).toHaveLength(1);
      expect((await row(o.id)).status).toBe(u.result === 'undone' ? 'rejected' : 'shipped');
    }
  });

  test('only admins may call either function', async () => {
    const o = await make();
    for (const name of ['admin_approve_order', 'admin_undo_approval']) {
      expect((await anon.rpc(name, { p_ref: o.n, p_reason: REASON })).error?.code).toBe('42501');
      expect((await service.rpc(name, { p_ref: o.n, p_reason: REASON })).error?.code).toBe('42501');
    }
    expect((await row(o.id)).status).toBe('pending');
  });
});
