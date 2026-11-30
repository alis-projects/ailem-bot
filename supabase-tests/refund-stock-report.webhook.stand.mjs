// Refund / return stock check (fix-refund-stock-report.sql) through the REAL
// stand webhook (Payme) and the admin RPC «Qabul qilindi». LOCAL ONLY.
// Every created row id is written to refund-check-ids.json; cleanup is a
// separate step (by those ids). Nothing leaves the machine.
import fs from 'node:fs';
import { execSync, execFileSync } from 'node:child_process';

const DIR = '/Users/ali/ailem-bot/local-staging';
const OUT = process.env.IDS_FILE || '/tmp/refund-check-ids.json';
const env = execSync('supabase status -o env', { cwd: DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const get = (k) => (env.match(new RegExp(`^${k}="(.*)"$`, 'm')) || [])[1];
const API = get('API_URL'); const SERVICE = get('SERVICE_ROLE_KEY'); const ANON = get('ANON_KEY');
const APP = 'http://localhost:3120';
if (API !== 'http://127.0.0.1:55721') throw new Error('local stand only');
const PSQL = '/opt/homebrew/opt/postgresql@17/bin/psql';
const sql = (s) => execFileSync(PSQL, ['postgresql://postgres:postgres@127.0.0.1:55722/postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', s], { encoding: 'utf8' }).trim();
const PAYME_AUTH = `Basic ${Buffer.from('Paycom:local-staging-dummy').toString('base64')}`;

const ids = { products: [], orders: [], users: [] };
const save = () => fs.writeFileSync(OUT, JSON.stringify(ids, null, 2));
const svc = async (method, path, body) => {
  const r = await fetch(`${API}/rest/v1/${path}`, { method, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(j)}`);
  return j;
};
let ip = 0;
const payme = async (method, params) => (await fetch(`${APP}/api/payme-webhook`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: PAYME_AUTH, 'X-Forwarded-For': `198.51.100.${(++ip % 250) + 1}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
})).json();

// admin session for «Qabul qilindi»
const pw = (() => { const u = JSON.parse(fs.readFileSync(`${DIR}/.test-users.json`, 'utf8')); const w = (o) => { if (!o || typeof o !== 'object') return null; if (String(o.email || '').startsWith('admin@')) return o.password; for (const v of Object.values(o)) { const r = w(v); if (r) return r; } return null; }; return w(u); })();
const tok = (await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@staging.local', password: pw }) })).json()).access_token;
const confirmReturn = async (ref) => (await fetch(`${API}/rest/v1/rpc/admin_confirm_return`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_ref: ref }) })).json();

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` — ${detail}` : ''}`); };

const category = sql("select name from categories limit 1");
const RUN = Date.now().toString().slice(-7);
const [buyer] = await svc('POST', 'users', { name: `REFUND-CHECK ${RUN}`, referral_code: `RC${RUN}`, bonus_points: 0, total_orders: 0 });
ids.users.push(buyer.id); save();

async function makeProduct(tag) {
  const [p] = await svc('POST', 'products', { name: `REFUND-CHECK ${tag} ${RUN}`, image: 'x.jpg', price: 50000, stock: 0, category_name: category, visible: false,
    variants: [{ color: 'Oq', size: '1', stock: 10, sku: `RC-${tag}-A-${RUN}` }, { color: 'Qora', size: '2', stock: 10, sku: `RC-${tag}-B-${RUN}` }] });
  ids.products.push(p.id); save();
  const [A, B] = p.variants;
  return { id: p.id, A: A.variant_id, B: B.variant_id };
}
const variantStock = (pid) => {
  const r = sql(`select coalesce(jsonb_object_agg(v->>'variant_id', (v->>'stock')::int), '{}') from products, jsonb_array_elements(variants) v where id = '${pid}'`);
  return JSON.parse(r || '{}');
};
const bonus = () => Number(sql(`select bonus_points from users where id = '${buyer.id}'`));
const journal = (orderId) => sql(`select count(*) || ':' || coalesce(string_agg((metadata::jsonb)->>'result', ','), '') from audit_logs where action = 'order.stock_return' and entity_id = '${orderId}'`);

async function paidOrder(p, items) {
  const ref = `${RUN}${ids.orders.length + 1}`;
  const total = items.reduce((s, i) => s + i.quantity * 50000, 0);
  const [o] = await svc('POST', 'orders', {
    id: `rc-${ref}`, order_number: `RC-${ref}`, status: 'pending', total, subtotal: total, delivery_fee: 0, payme_order_id: ref,
    user_id: buyer.id, user_name: 'REFUND-CHECK', user_phone: '+998000000000', delivery_info: { type: 'self_pickup' },
    items: items.map(i => ({ productId: p.id, productName: `REFUND-CHECK ${RUN}`, variantId: i.v, color: i.color, size: i.size, quantity: i.quantity, price: 50000 }))
  });
  ids.orders.push(o.id); save();
  const tx = `rc-tx-${ref}`;
  const c = await payme('CreateTransaction', { id: tx, time: Date.now(), amount: total * 100, account: { order_id: ref } });
  const pf = await payme('PerformTransaction', { id: tx });
  if (pf.result?.state !== 2) throw new Error(`perform failed: ${JSON.stringify(c)} ${JSON.stringify(pf)}`);
  return { id: o.id, ref, number: o.order_number, tx, total };
}
const orderRow = (id) => JSON.parse(sql(`select json_build_object('status', status, 'payme_state', payme_state, 'stock', refund->>'stock', 'missed', jsonb_array_length(coalesce(refund->'stock_missed','[]')), 'recon', refund->'reconcile', 'bonus_revoked', refund->>'bonus_revoked', 'received', return_received_at is not null) from orders where id = '${id}'`));

try {
  // ---------------------------------------------------------------- S1 normal refund
  {
    const p = await makeProduct('S1');
    const b0 = bonus();
    const o = await paidOrder(p, [{ v: p.A, color: 'Oq', size: '1', quantity: 2 }, { v: p.B, color: 'Qora', size: '2', quantity: 1 }]);
    const afterPay = variantStock(p.id); const bPaid = bonus();
    check('S1 paid: stock taken once (A 10→8, B 10→9), bonus earned', afterPay[p.A] === 8 && afterPay[p.B] === 9 && bPaid > b0, `A ${afterPay[p.A]} B ${afterPay[p.B]} bonus ${b0}→${bPaid}`);
    const c1 = await payme('CancelTransaction', { id: o.tx, reason: 5 });
    const s1 = variantStock(p.id); const r1 = orderRow(o.id);
    check('S1 refund: Payme state -2, status refunded, stock back to 10/10, refund.stock returned, no reconciliation', c1.result?.state === -2 && r1.status === 'refunded' && s1[p.A] === 10 && s1[p.B] === 10 && r1.stock === 'returned' && !r1.recon?.includes?.('stock_not_returned'), JSON.stringify({ state: c1.result?.state, ...r1, A: s1[p.A], B: s1[p.B] }));
    check('S1 refund: bonus revoked back to the start', bonus() === b0, `${bPaid}→${bonus()}`);
    check('S1 journal: one order.stock_return row «returned»', journal(o.id) === '1:returned', journal(o.id));
    // webhook repeated: sequential and concurrent
    const again = await payme('CancelTransaction', { id: o.tx, reason: 5 });
    const many = await Promise.all(Array.from({ length: 4 }, () => payme('CancelTransaction', { id: o.tx, reason: 5 })));
    const s1b = variantStock(p.id);
    check('S1 repeated CancelTransaction (1 + 4 concurrent): same answer, stock / bonus / journal unchanged',
      again.result?.state === -2 && many.every(m => m.result?.state === -2) && s1b[p.A] === 10 && s1b[p.B] === 10 && bonus() === b0 && journal(o.id) === '1:returned',
      JSON.stringify({ again: again.result?.state, many: many.map(m => m.result?.state ?? m.error?.code), A: s1b[p.A], B: s1b[p.B], bonus: bonus(), j: journal(o.id) }));
  }

  // ---------------------------------------------------------------- S2 partial loss (variant removed after payment)
  {
    const p = await makeProduct('S2');
    const b0 = bonus();
    const o = await paidOrder(p, [{ v: p.A, color: 'Oq', size: '1', quantity: 2 }, { v: p.B, color: 'Qora', size: '2', quantity: 3 }]);
    // admin removes variant B after the order was paid (allowed: its reservation is consumed)
    sql(`update products set variants = (select jsonb_agg(v) from jsonb_array_elements(variants) v where v->>'variant_id' <> '${p.B}') where id = '${p.id}'`);
    const c = await payme('CancelTransaction', { id: o.tx, reason: 5 });
    const s = variantStock(p.id); const r = orderRow(o.id);
    check('S2 refund not held up: Payme state -2, status refunded, bonus revoked', c.result?.state === -2 && r.status === 'refunded' && bonus() === b0, JSON.stringify({ state: c.result?.state, status: r.status, bonus: bonus(), b0 }));
    check('S2 stock: A back 8→10, B (removed) not credited anywhere; product stock untouched', s[p.A] === 10 && Object.keys(s).length === 1 && sql(`select stock from products where id='${p.id}'`) === '0', JSON.stringify(s));
    check('S2 record: partly_returned, 1 missed, «stock_not_returned»', r.stock === 'partly_returned' && r.missed === 1 && r.recon.includes('stock_not_returned'), JSON.stringify(r));
    check('S2 journal: one row «partly_returned»', journal(o.id) === '1:partly_returned', journal(o.id));
    await payme('CancelTransaction', { id: o.tx, reason: 5 });
    check('S2 repeated webhook: nothing changes', variantStock(p.id)[p.A] === 10 && journal(o.id) === '1:partly_returned' && bonus() === b0);
  }

  // ---------------------------------------------------------------- S3 full loss (product deleted after payment)
  {
    const p = await makeProduct('S3');
    const b0 = bonus();
    const o = await paidOrder(p, [{ v: p.A, color: 'Oq', size: '1', quantity: 1 }]);
    sql(`delete from products where id = '${p.id}'`);
    const c = await payme('CancelTransaction', { id: o.tx, reason: 5 });
    const r = orderRow(o.id);
    check('S3 product deleted: refund not held up (state -2, refunded, bonus revoked)', c.result?.state === -2 && r.status === 'refunded' && bonus() === b0, JSON.stringify({ state: c.result?.state, status: r.status }));
    check('S3 record: not_returned + reconciliation; journal «not_returned»', r.stock === 'not_returned' && r.recon.includes('stock_not_returned') && journal(o.id) === '1:not_returned', JSON.stringify({ ...r, j: journal(o.id) }));
  }

  // ---------------------------------------------------------------- S4 shipped → return_pending → «Qabul qilindi» (twice)
  {
    const p = await makeProduct('S4');
    const b0 = bonus();
    const o = await paidOrder(p, [{ v: p.A, color: 'Oq', size: '1', quantity: 2 }, { v: p.B, color: 'Qora', size: '2', quantity: 1 }]);
    sql(`update orders set status = 'shipped' where id = '${o.id}'`);
    const c = await payme('CancelTransaction', { id: o.tx, reason: 5 });
    const mid = variantStock(p.id); const r0 = orderRow(o.id);
    check('S4 refund of a shipped order: money + bonus back now, stock waits for the goods', c.result?.state === -2 && r0.status === 'return_pending' && r0.stock === 'awaiting_return' && mid[p.A] === 8 && mid[p.B] === 9 && bonus() === b0 && journal(o.id) === '0:', JSON.stringify({ ...r0, mid, bonus: bonus(), j: journal(o.id) }));
    // variant B removed before the goods came back
    sql(`update products set variants = (select jsonb_agg(v) from jsonb_array_elements(variants) v where v->>'variant_id' <> '${p.B}') where id = '${p.id}'`);
    const q1 = await confirmReturn(o.number);
    const s1 = variantStock(p.id); const r1 = orderRow(o.id);
    check('S4 «Qabul qilindi»: received, A back to 10, B not credited, partly_returned', q1.result === 'received' && r1.status === 'refunded' && r1.received && s1[p.A] === 10 && Object.keys(s1).length === 1 && r1.stock === 'partly_returned', JSON.stringify({ q1, ...r1, s1 }));
    check('S4 journal: one row «partly_returned» (admin)', journal(o.id) === '1:partly_returned' && sql(`select admin_email from audit_logs where action='order.stock_return' and entity_id='${o.id}'`) === 'admin@staging.local', journal(o.id));
    const q2 = await confirmReturn(o.number);
    const q3 = await Promise.all([confirmReturn(o.number), confirmReturn(o.number)]);
    const s2 = variantStock(p.id);
    check('S4 repeated «Qabul qilindi» (1 + 2 concurrent): already_received, stock / journal unchanged', q2.result === 'already_received' && q3.every(x => x.result === 'already_received') && s2[p.A] === 10 && journal(o.id) === '1:partly_returned' && bonus() === b0, JSON.stringify({ q2: q2.result, q3: q3.map(x => x.result), s2 }));
    await payme('CancelTransaction', { id: o.tx, reason: 5 });
    check('S4 Payme repeat after the return: nothing changes', variantStock(p.id)[p.A] === 10 && journal(o.id) === '1:partly_returned');
  }
} catch (e) {
  console.error('ERROR', e.message);
  results.push({ name: 'script error', ok: false });
} finally {
  save();
  console.log(`\n${results.filter(r => r.ok).length}/${results.length} passed; created ids → ${OUT}`);
}
