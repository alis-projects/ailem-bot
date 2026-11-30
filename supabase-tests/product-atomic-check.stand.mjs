// add-product-admin-rpcs.sql on the stand, each call its own request /
// transaction (as the admin panel does). Created product id → product-atomic-ids.json.
import fs from 'node:fs';
import { execSync, execFileSync } from 'node:child_process';
const DIR = '/Users/ali/ailem-bot/local-staging';
const OUT = process.env.IDS_FILE || '/tmp/product-atomic-check-ids.json';
const env = execSync('supabase status -o env', { cwd: DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const get = (k) => (env.match(new RegExp(`^${k}="(.*)"$`, 'm')) || [])[1];
const API = get('API_URL'); const ANON = get('ANON_KEY');
if (API !== 'http://127.0.0.1:55721') throw new Error('local stand only');
const sql = (s) => execFileSync('/opt/homebrew/opt/postgresql@17/bin/psql', ['postgresql://postgres:postgres@127.0.0.1:55722/postgres', '-X', '-q', '-At', '-c', s], { encoding: 'utf8' }).trim();
const pw = (() => { const u = JSON.parse(fs.readFileSync(`${DIR}/.test-users.json`, 'utf8')); const w = (o) => { if (!o || typeof o !== 'object') return null; if (String(o.email || '').startsWith('admin@')) return o.password; for (const v of Object.values(o)) { const r = w(v); if (r) return r; } return null; }; return w(u); })();
const tok = (await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@staging.local', password: pw }) })).json()).access_token;
const rpc = async (fn, args, bearer = tok) => {
  const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  return { status: r.status, body: await r.json() };
};
const ids = { products: [] };
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` — ${detail}` : ''}`); };
const journal = (id) => sql(`select coalesce(string_agg(action, ',' order by created_at), '') from audit_logs where entity_id = '${id}'`);
const cat = sql('select name from categories limit 1');
try {
  const c = await rpc('admin_save_product', { p_id: null, p_data: { name: 'ATOMIC test', image: 'x.jpg', price: 1000, category_name: cat, colors: ['Oq'], sizes: ['1'], variants: [{ color: 'Oq', size: '1', stock: 3, sku: 'AT-1' }], visible: false }, p_expected_updated_at: null, p_meta: {} });
  const id = c.body.product?.id; ids.products.push(id); fs.writeFileSync(OUT, JSON.stringify(ids));
  check('create: product + one journal row «product.create», admin stamped', c.body.result === 'ok' && journal(id) === 'product.create' && sql(`select admin_email from audit_logs where entity_id='${id}'`) === 'admin@staging.local', journal(id));
  const t0 = c.body.product.updated_at;
  const u = await rpc('admin_save_product', { p_id: id, p_data: { price: 1200, name: 'ATOMIC test 2' }, p_expected_updated_at: t0, p_meta: {} });
  check('update: changed fields only', u.body.result === 'ok' && sql(`select (metadata::jsonb)->>'changed_fields' from audit_logs where entity_id='${id}' and action='product.update'`) === '["name", "price"]');
  const stale = await rpc('admin_save_product', { p_id: id, p_data: { price: 1 }, p_expected_updated_at: t0, p_meta: {} });
  check('stale form (old updated_at): refused, nothing saved or journalled', stale.body.result === 'stale' && sql(`select price from products where id='${id}'`) === '1200.00' && journal(id) === 'product.create,product.update', JSON.stringify(stale.body));
  const same = await rpc('admin_save_product', { p_id: id, p_data: { price: 1200 }, p_expected_updated_at: u.body.product.updated_at, p_meta: {} });
  check('saving the same values: ok, no extra journal row', same.body.result === 'ok' && same.body.unchanged === true && journal(id) === 'product.create,product.update');
  // a sale reserves stock (updated_at bumps) → the open form is stale
  sql(`update products set variants = jsonb_set(variants, '{0,stock}', '2') where id='${id}'`);
  const afterSale = await rpc('admin_save_product', { p_id: id, p_data: { name: 'overwrite' }, p_expected_updated_at: u.body.product.updated_at, p_meta: {} });
  check('stock changed meanwhile (payment): the old form is refused (no stale stock written back)', afterSale.body.result === 'stale');
  const dupSku = await rpc('admin_save_product', { p_id: id, p_data: { variants: [{ color: 'Oq', size: '1', stock: 2, sku: 'D' }, { color: 'Oq', size: '2', stock: 1, sku: 'D' }] }, p_expected_updated_at: null, p_meta: {} });
  check('duplicate SKU inside the product: existing guard still refuses, nothing journalled', dupSku.status >= 400 && journal(id) === 'product.create,product.update', `HTTP ${dupSku.status} ${JSON.stringify(dupSku.body).slice(0, 120)}`);
  const v1 = await rpc('admin_set_product_visible', { p_id: id, p_visible: true });
  const v2 = await rpc('admin_set_product_visible', { p_id: id, p_visible: true });
  check('publish once; repeat = unchanged, no extra row', v1.body.result === 'ok' && v2.body.unchanged === true && journal(id) === 'product.create,product.update,product.publish');
  const conc = await Promise.all([1, 2, 3].map(n => rpc('admin_save_product', { p_id: id, p_data: { price: 1300 }, p_expected_updated_at: null, p_meta: {} })));
  check('3 concurrent identical saves: one journal row', conc.every(r => r.body.result === 'ok') && journal(id) === 'product.create,product.update,product.publish,product.update', journal(id));
  const anon = await rpc('admin_save_product', { p_id: id, p_data: { price: 1 }, p_expected_updated_at: null, p_meta: {} }, ANON);
  check('anon refused', anon.status === 401 || anon.body?.result === 'forbidden', `HTTP ${anon.status}`);
  const d = await rpc('admin_delete_product', { p_id: id });
  const d2 = await rpc('admin_delete_product', { p_id: id });
  check('delete: row gone, journal «product.delete» with the old state; repeat = not_found', d.body.result === 'ok' && d2.body.result === 'not_found' && sql(`select count(*) from products where id='${id}'`) === '0' && journal(id).endsWith('product.delete') && sql(`select (old_data::jsonb)->>'name' from audit_logs where entity_id='${id}' and action='product.delete'`) === 'ATOMIC test 2', journal(id));
} finally {
  fs.writeFileSync(OUT, JSON.stringify(ids));
  console.log(`${results.filter(Boolean).length}/${results.length} passed; ids → ${OUT}`);
}
