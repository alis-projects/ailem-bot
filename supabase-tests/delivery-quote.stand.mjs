// Checkout quote on the stand (af075ba + PR #56): point without a rate is
// refused, an explicit 0 rate works, Yandex / BTS postpaid. Quote mode only —
// no order is created. Fixtures through the admin RPCs; ids → quote-check-ids.json.
import fs from 'node:fs';
import { execSync, execFileSync } from 'node:child_process';
const DIR = '/Users/ali/ailem-bot/local-staging';
const OUT = process.env.IDS_FILE || '/tmp/quote-check-ids.json';
const env = execSync('supabase status -o env', { cwd: DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const get = (k) => (env.match(new RegExp(`^${k}="(.*)"$`, 'm')) || [])[1];
const API = get('API_URL'); const ANON = get('ANON_KEY');
if (API !== 'http://127.0.0.1:55721') throw new Error('local stand only');
const APP = 'http://localhost:3120';
const sql = (s) => execFileSync('/opt/homebrew/opt/postgresql@17/bin/psql', ['postgresql://postgres:postgres@127.0.0.1:55722/postgres', '-X', '-q', '-At', '-c', s], { encoding: 'utf8' }).trim();
const pw = (() => { const u = JSON.parse(fs.readFileSync(`${DIR}/.test-users.json`, 'utf8')); const w = (o) => { if (!o || typeof o !== 'object') return null; if (String(o.email || '').startsWith('admin@')) return o.password; for (const v of Object.values(o)) { const r = w(v); if (r) return r; } return null; }; return w(u); })();
const tok = (await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@staging.local', password: pw }) })).json()).access_token;
const rpc = async (fn, args) => (await fetch(`${API}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) })).json();
const ids = { rates: [], points: [] };
const save = () => fs.writeFileSync(OUT, JSON.stringify(ids, null, 2));
let ip = 0;
const quote = async (delivery) => {
  const r = await fetch(`${APP}/api/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.9.0.${++ip}` },
    body: JSON.stringify({ mode: 'quote', account: 'guest', items: [{ productId: PRODUCT, quantity: 1 }], useBonusPoints: false, delivery: { fullName: 'STAND Quote', phone: '+998 90 000 00 00', ...delivery } }) });
  return { status: r.status, json: await r.json() };
};
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` — ${detail}` : ''}`); };

const PRODUCT = sql(`select id from products where visible is not false and (stock > 0 or exists (select 1 from jsonb_array_elements(variants) v where (v->>'stock')::int > 0)) and (variants is null or jsonb_array_length(variants) = 0) limit 1`);
if (!PRODUCT) throw new Error('no in-stock product without variants on the stand');
try {
  const zero = await rpc('admin_save_shipping_rate', { p_id: null, p_data: { courier: 'STANDQ', state: 'Nol viloyati', firstKg: 0, additionalKg: 0 } });
  ids.rates.push(zero.rate.id); save();
  const pZero = await rpc('admin_save_pickup_point', { p_id: null, p_data: { name: 'Nol punkt', courierService: 'STANDQ', state: 'Nol viloyati', city: 'Nol', address: 'Nol 1' } });
  ids.points.push(pZero.point.id); save();
  const pNone = await rpc('admin_save_pickup_point', { p_id: null, p_data: { name: 'Tarifsiz punkt', courierService: 'STANDQ', state: "Bo'sh viloyat", city: 'Bosh', address: 'Bosh 1' } });
  ids.points.push(pNone.point.id); save();
  check('admin: point in the 0-rate region has a rate, the other has none', pZero.hasRate === true && pNone.hasRate === false, JSON.stringify({ zero: pZero.hasRate, none: pNone.hasRate }));

  const qZero = await quote({ courier: 'STANDQ', pickupPointId: pZero.point.id, state: 'Nol viloyati' });
  check('explicit 0 rate: quote 200, fee 0, prepaid, total = subtotal', qZero.status === 200 && qZero.json.quote.deliveryFee === 0 && qZero.json.quote.shippingPaymentType === 'prepaid' && qZero.json.quote.total === qZero.json.quote.subtotal, JSON.stringify(qZero.json.quote && { fee: qZero.json.quote.deliveryFee, type: qZero.json.quote.shippingPaymentType, total: qZero.json.quote.total, sub: qZero.json.quote.subtotal }));
  const qNone = await quote({ courier: 'STANDQ', pickupPointId: pNone.point.id, state: "Bo'sh viloyat" });
  check('no rate: refused 409 DELIVERY_RATE_UNAVAILABLE with an Uzbek explanation (no free delivery)', qNone.status === 409 && qNone.json.error === 'DELIVERY_RATE_UNAVAILABLE' && /tarifi mavjud emas/.test(qNone.json.message), JSON.stringify(qNone));
  const qY = await quote({ courier: 'Yandex', district: 'Chilonzor', address: 'STAND 1' });
  check('Yandex: fee 0 in the total, postpaid', qY.status === 200 && qY.json.quote.deliveryFee === 0 && qY.json.quote.shippingPaymentType === 'postpaid', JSON.stringify(qY.json.quote ? { fee: qY.json.quote.deliveryFee, type: qY.json.quote.shippingPaymentType } : qY.json));
  const qB = await quote({ courier: 'BTS', address: 'STAND BTS' });
  check('BTS: fee 0 in the total, postpaid', qB.status === 200 && qB.json.quote.deliveryFee === 0 && qB.json.quote.shippingPaymentType === 'postpaid', JSON.stringify(qB.json.quote ? { fee: qB.json.quote.deliveryFee, type: qB.json.quote.shippingPaymentType } : qB.json));
  // add the missing rate → the point works again
  const add = await rpc('admin_save_shipping_rate', { p_id: null, p_data: { courier: 'STANDQ', state: "bo'sh viloyat", firstKg: 12000, additionalKg: 3000 } });
  ids.rates.push(add.rate.id); save();
  const qAfter = await quote({ courier: 'STANDQ', pickupPointId: pNone.point.id, state: "Bo'sh viloyat" });
  check('rate added (case differs, only match): quote 200 with fee 12000 prepaid', qAfter.status === 200 && qAfter.json.quote.deliveryFee === 12000 && qAfter.json.quote.shippingPaymentType === 'prepaid', JSON.stringify(qAfter.json.quote ? { fee: qAfter.json.quote.deliveryFee } : qAfter.json));
  check('no order was created', sql(`select count(*) from orders where user_name = 'STAND Quote'`) === '0');
} finally {
  save();
  console.log(`${results.filter(Boolean).length}/${results.length} passed; ids → ${OUT}`);
}
