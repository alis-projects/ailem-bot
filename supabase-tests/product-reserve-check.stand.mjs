// Payme-held reservation vs admin_save_product (stand). ids → product-reserve-ids.json
import fs from 'node:fs';
import { execSync, execFileSync } from 'node:child_process';
const DIR = '/Users/ali/ailem-bot/local-staging';
const OUT = process.env.IDS_FILE || '/tmp/product-reserve-check-ids.json';
const env = execSync('supabase status -o env', { cwd: DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const get = (k) => (env.match(new RegExp(`^${k}="(.*)"$`, 'm')) || [])[1];
const API = get('API_URL'); const ANON = get('ANON_KEY'); const SERVICE = get('SERVICE_ROLE_KEY');
if (API !== 'http://127.0.0.1:55721') throw new Error('local only');
const sql = (s) => execFileSync('/opt/homebrew/opt/postgresql@17/bin/psql', ['postgresql://postgres:postgres@127.0.0.1:55722/postgres', '-X', '-q', '-At', '-c', s], { encoding: 'utf8' }).trim();
const pw = (() => { const u = JSON.parse(fs.readFileSync(`${DIR}/.test-users.json`, 'utf8')); const w = (o) => { if (!o || typeof o !== 'object') return null; if (String(o.email || '').startsWith('admin@')) return o.password; for (const v of Object.values(o)) { const r = w(v); if (r) return r; } return null; }; return w(u); })();
const tok = (await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@staging.local', password: pw }) })).json()).access_token;
const rpc = async (fn, args) => { const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) }); return { status: r.status, body: await r.json() }; };
const svc = async (method, path, body) => { const r = await fetch(`${API}/rest/v1/${path}`, { method, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
const payme = async (method, params) => (await fetch('http://localhost:3120/api/payme-webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from('Paycom:local-staging-dummy').toString('base64')}`, 'X-Forwarded-For': '198.51.100.77' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
const ids = { products: [], orders: [] };
const save = () => fs.writeFileSync(OUT, JSON.stringify(ids));
const results = []; const check = (n, ok, d = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}: ${n}${d ? ` — ${d}` : ''}`); };
const journal = (id) => sql(`select coalesce(string_agg(action, ',' order by created_at), '') from audit_logs where entity_id = '${id}'`);
try {
  const c = await rpc('admin_save_product', { p_id: null, p_data: { name: 'ATOMIC R', image: 'x.jpg', price: 1000, category_name: sql('select name from categories limit 1'), variants: [{ color: 'Oq', size: '1', stock: 5 }, { color: 'Qora', size: '2', stock: 5 }], visible: false }, p_expected_updated_at: null, p_meta: {} });
  const p = c.body.product; ids.products.push(p.id); save();
  const [A, B] = p.variants.map(v => v.variant_id);
  const ref = `${Date.now()}`.slice(-9);
  const [o] = await svc('POST', 'orders', { id: `ar-${ref}`, order_number: `AR-${ref}`, status: 'pending', total: 1000, subtotal: 1000, delivery_fee: 0, payme_order_id: ref, user_id: 'stand', user_name: 'ATOMIC R', user_phone: '+998000000000', delivery_info: { type: 'self_pickup' }, items: [{ productId: p.id, productName: 'ATOMIC R', variantId: B, color: 'Qora', size: '2', quantity: 1, price: 1000 }] });
  ids.orders.push(o.id); save();
  const ct = await payme('CreateTransaction', { id: `ar-tx-${ref}`, time: Date.now(), amount: 100000, account: { order_id: ref } });
  check('Payme CreateTransaction holds B', ct.result?.state === 1 && sql(`select (variants->1->>'stock') from products where id='${p.id}'`) === '4', JSON.stringify(ct.result || ct.error));
  const before = journal(p.id);
  const rm = await rpc('admin_save_product', { p_id: p.id, p_data: { variants: [{ variant_id: A, color: 'Oq', size: '1', stock: 5 }] }, p_expected_updated_at: null, p_meta: {} });
  check('removing the reserved variant through the RPC: refused by the existing guard, nothing journalled', rm.status >= 400 && /reserv|band/i.test(JSON.stringify(rm.body)) && journal(p.id) === before && sql(`select jsonb_array_length(variants) from products where id='${p.id}'`) === '2', `HTTP ${rm.status} ${JSON.stringify(rm.body).slice(0, 140)}`);
  const rename = await rpc('admin_save_product', { p_id: p.id, p_data: { variants: [{ variant_id: A, color: 'Oq', size: '1', stock: 5 }, { variant_id: B, color: 'Qora rang', size: '2', stock: 4 }] }, p_expected_updated_at: null, p_meta: {} });
  check('renaming the reserved variant (id kept): allowed, journalled once', rename.body.result === 'ok' && journal(p.id) === `${before},product.update`, JSON.stringify(rename.body.result));
  const cancel = await payme('CancelTransaction', { id: `ar-tx-${ref}`, reason: 3 });
  check('Payme cancel releases the hold on the renamed variant (same id)', cancel.result?.state === -1 && sql(`select (variants->1->>'stock') from products where id='${p.id}'`) === '5', JSON.stringify(cancel.result || cancel.error));
} finally { save(); console.log(`${results.filter(Boolean).length}/${results.length} passed; ids → ${OUT}`); }
