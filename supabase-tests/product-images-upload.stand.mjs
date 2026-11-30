// product-images upload rules on the stand, as the admin panel uploads
// (Storage API, admin session). Uploaded paths → bucket-upload-ids.json.
import fs from 'node:fs';
import { execSync } from 'node:child_process';
const DIR = '/Users/ali/ailem-bot/local-staging';
const OUT = process.env.IDS_FILE || '/tmp/bucket-upload-ids.json';
const env = execSync('supabase status -o env', { cwd: DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const get = (k) => (env.match(new RegExp(`^${k}="(.*)"$`, 'm')) || [])[1];
const API = get('API_URL'); const ANON = get('ANON_KEY');
if (API !== 'http://127.0.0.1:55721') throw new Error('local only');
const pw = (() => { const u = JSON.parse(fs.readFileSync(`${DIR}/.test-users.json`, 'utf8')); const w = (o) => { if (!o || typeof o !== 'object') return null; if (String(o.email || '').startsWith('admin@')) return o.password; for (const v of Object.values(o)) { const r = w(v); if (r) return r; } return null; }; return w(u); })();
const tok = (await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@staging.local', password: pw }) })).json()).access_token;
const uploaded = [];
const RUN = Date.now();
const up = async (name, type, bytes, bearer = tok) => {
  const path = `bucket-check-${RUN}/${name}`;
  const headers = { apikey: ANON, Authorization: `Bearer ${bearer}`, 'x-upsert': 'false' };
  if (type !== null) headers['Content-Type'] = type;
  const r = await fetch(`${API}/storage/v1/object/product-images/${path}`, { method: 'POST', headers, body: bytes });
  if (r.ok) { uploaded.push(path); fs.writeFileSync(OUT, JSON.stringify(uploaded)); }
  return r.status;
};
const results = []; const check = (n, ok, d = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}: ${n}${d ? ` — ${d}` : ''}`); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
try {
  for (const [n, t] of [['a.png', 'image/png'], ['a.jpg', 'image/jpeg'], ['a.webp', 'image/webp'], ['a.gif', 'image/gif'], ['a.avif', 'image/avif'], ['a.svg', 'image/svg+xml'], ['a.heic', 'image/heic'], ['a.heif', 'image/heif']]) {
    const s = await up(n, t, PNG);
    check(`admin upload ${t}: allowed`, s === 200, `HTTP ${s}`);
  }
  check('admin upload text/html: refused', (await up('x.html', 'text/html', Buffer.from('<script>1</script>'))) >= 400);
  check('admin upload application/pdf: refused', (await up('x.pdf', 'application/pdf', Buffer.from('%PDF'))) >= 400);
  check('admin upload with an EMPTY content type (old app, HEIC on some browsers): refused — why the app now sends the type from the extension', (await up('noext.heic', '', PNG)) >= 400);
  check('admin upload 10 MB + 1 byte: refused', (await up('big.jpg', 'image/jpeg', Buffer.alloc(10 * 1024 * 1024 + 1))) >= 400);
  check('admin upload exactly 10 MB: allowed', (await up('ten.jpg', 'image/jpeg', Buffer.alloc(10 * 1024 * 1024))) === 200);
  check('anon upload png: refused (admin-only policy kept)', (await up('anon.png', 'image/png', PNG, ANON)) >= 400);
  const existing = await fetch(`${API}/storage/v1/object/public/product-images/categories/choyshab.svg`);
  check('existing pictures still served publicly', existing.status === 200 && /svg/.test(existing.headers.get('content-type') || ''), `HTTP ${existing.status} ${existing.headers.get('content-type')}`);
  const mine = await fetch(`${API}/storage/v1/object/public/product-images/${uploaded[0]}`);
  check('a new upload is served publicly', mine.status === 200);
} finally {
  fs.writeFileSync(OUT, JSON.stringify(uploaded));
  console.log(`${results.filter(Boolean).length}/${results.length} passed; uploaded ${uploaded.length} → ${OUT}`);
}
