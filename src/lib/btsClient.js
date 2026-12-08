// BTS Express API (https://docs.bts.uz) — server only. Used to show the buyer
// an ESTIMATE of the BTS delivery price at checkout. The delivery itself is
// still paid to BTS on receipt and never added to the order total.
//
// Configuration (server environment, never in code or the browser bundle):
//   BTS_API_URL            base URL, e.g. the test server https://apitest.bts.uz:28345
//   BTS_LOGIN, BTS_PASSWORD credentials issued by BTS
//   BTS_SENDER_CITY_CODE   BTS city code of the shop (sender), from /v1/directory/cities
//   BTS_PARCEL_CM          default parcel size "LxWxH" in cm (products have no dimensions), default 30x20x10
// Missing configuration → the estimate is "unavailable", never 0.
//
// Docs (2026-11-30): POST /auth/login {login, password} → data.access_token (1 day),
// data.refresh_token (30 days); POST /auth/refresh {refresh_token};
// POST /v1/order-calculate/index {senderCityCode, receiverCityCode, pickup_type,
// dropoff_type, is_multiple_cost, weight, volume:{x,y,z}} → data.branch_to_branch /
// branch_to_courier {available, price}; GET /v1/directory/regions,
// GET /v1/directory/cities?regionCode=… (items[].code is the city code).
// Units of weight / volume and the currency are not stated in the docs — kg, cm
// and UZS are assumed and must be confirmed with BTS.

const TIMEOUT_MS = 8000;
const ACCESS_TTL_MS = 23 * 60 * 60 * 1000;   // docs: 1 day — refresh a bit earlier
const REFRESH_TTL_MS = 29 * 24 * 60 * 60 * 1000;

export class BtsUnavailable extends Error {
  constructor(reason, detail) {
    super(`bts: ${reason}`);
    this.name = 'BtsUnavailable';
    this.reason = reason; // not_configured | network | auth | rejected | bad_response | no_price
    this.detail = detail;
  }
}

export function btsConfig(env = process.env) {
  const baseUrl = String(env.BTS_API_URL || '').trim().replace(/\/+$/, '');
  const login = env.BTS_LOGIN || '';
  const password = env.BTS_PASSWORD || '';
  const senderCityCode = String(env.BTS_SENDER_CITY_CODE || '').trim();
  const m = String(env.BTS_PARCEL_CM || '30x20x10').match(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/i);
  const parcel = m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : { x: 30, y: 20, z: 10 };
  return { baseUrl, login, password, senderCityCode, parcel, configured: Boolean(baseUrl && login && password && senderCityCode) };
}

const positivePrice = (p) => {
  const n = typeof p === 'string' ? Number(p.replace(/\s/g, '')) : Number(p);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

export function createBtsClient({ config = btsConfig(), fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let tokens = null; // { access, accessUntil, refresh, refreshUntil }
  let pending = null; // one login / refresh at a time for concurrent requests

  async function call(path, { method = 'GET', body, token } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetchImpl(`${config.baseUrl}${path}`, {
        method,
        signal: ctrl.signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          language: 'uz',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      });
    } catch (e) {
      throw new BtsUnavailable('network', e?.name === 'AbortError' ? 'timeout' : 'fetch failed');
    } finally {
      clearTimeout(timer);
    }
    let json = null;
    try { json = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, json };
  }

  const keep = (json) => {
    const access = json?.data?.access_token;
    const refresh = json?.data?.refresh_token;
    if (typeof access !== 'string' || !access) throw new BtsUnavailable('auth', 'no access token');
    tokens = { access, accessUntil: now() + ACCESS_TTL_MS, refresh: refresh || null, refreshUntil: refresh ? now() + REFRESH_TTL_MS : 0 };
    return access;
  };

  async function token({ force = false } = {}) {
    if (!config.configured) throw new BtsUnavailable('not_configured');
    if (!force && tokens && tokens.accessUntil > now()) return tokens.access;
    if (pending) return pending;
    pending = obtain().finally(() => { pending = null; });
    return pending;
  }

  async function obtain() {
    if (tokens?.refresh && tokens.refreshUntil > now()) {
      const r = await call('/auth/refresh', { method: 'POST', body: { refresh_token: tokens.refresh }, token: tokens.access });
      if (r.status === 200 && r.json?.status !== false) return keep(r.json);
    }
    tokens = null;
    const r = await call('/auth/login', { method: 'POST', body: { login: config.login, password: config.password } });
    if (r.status !== 200 || r.json?.status === false) throw new BtsUnavailable('auth', `login HTTP ${r.status}`);
    return keep(r.json);
  }

  // authorised call; one retry with a fresh token after 401
  async function authed(path, opts = {}) {
    let r = await call(path, { ...opts, token: await token() });
    if (r.status === 401) r = await call(path, { ...opts, token: await token({ force: true }) });
    if (r.status === 401 || r.status === 403) throw new BtsUnavailable('auth', `HTTP ${r.status}`);
    return r;
  }

  const items = (r) => {
    if (r.status !== 200 || r.json?.status === false) throw new BtsUnavailable(r.status === 422 ? 'rejected' : 'bad_response', `HTTP ${r.status}`);
    const list = r.json?.data?.items;
    if (!Array.isArray(list)) throw new BtsUnavailable('bad_response', 'no items');
    return list;
  };

  return {
    configured: config.configured,

    async regions() {
      return items(await authed('/v1/directory/regions?per-page=100'))
        .filter(i => i && i.code && i.name).map(i => ({ code: String(i.code), name: String(i.name) }));
    },

    async cities(regionCode) {
      if (!/^[0-9A-Za-z-]{1,10}$/.test(String(regionCode || ''))) throw new BtsUnavailable('rejected', 'bad region');
      return items(await authed(`/v1/directory/cities?regionCode=${encodeURIComponent(regionCode)}&per-page=500`))
        .filter(i => i && i.code && i.name)
        .map(i => ({ code: String(i.code), name: String(i.name), hasOffice: i.office_exists !== false }));
    },

    // BTS branches of a region / city (docs: GET /v1/directory/branches?regionCode=&cityCode=)
    async branches(regionCode, cityCode) {
      const ok = (v) => /^[0-9A-Za-z-]{1,20}$/.test(String(v || ''));
      if (!ok(regionCode) || (cityCode && !ok(cityCode))) throw new BtsUnavailable('rejected', 'bad region / city');
      const q = `regionCode=${encodeURIComponent(regionCode)}${cityCode ? `&cityCode=${encodeURIComponent(cityCode)}` : ''}&per-page=500`;
      return items(await authed(`/v1/directory/branches?${q}`))
        .filter(i => i && i.code)
        .map(i => ({ code: String(i.code), name: String(i.name || ''), cityCode: i.cityCode != null ? String(i.cityCode) : null, address: i.address || null }));
    },

    // → { branch: price|null, courier: price|null } — at least one price, otherwise throws
    async estimate({ receiverCityCode, weightKg, parcel = config.parcel }) {
      if (!/^[0-9A-Za-z-]{1,20}$/.test(String(receiverCityCode || ''))) throw new BtsUnavailable('rejected', 'bad city');
      const weight = Math.max(0.1, Math.round(Number(weightKg) * 100) / 100);
      if (!Number.isFinite(weight)) throw new BtsUnavailable('rejected', 'bad weight');
      const r = await authed('/v1/order-calculate/index', {
        method: 'POST',
        body: {
          senderCityCode: config.senderCityCode,
          receiverCityCode: String(receiverCityCode),
          pickup_type: 'branch',        // the shop hands the parcel in at a BTS branch
          dropoff_type: 'branch',
          is_multiple_cost: 1,          // all variants; we read branch_to_branch / branch_to_courier
          weight,
          volume: { x: parcel.x, y: parcel.y, z: parcel.z }
        }
      });
      if (r.status === 422) throw new BtsUnavailable('rejected', 'validation');
      if (r.status !== 200 || r.json?.status === false || !r.json?.data) throw new BtsUnavailable('bad_response', `HTTP ${r.status}`);
      const d = r.json.data;
      const pick = (v) => (v && v.available !== false ? positivePrice(v.price) : null);
      const branch = pick(d.branch_to_branch);
      const courier = pick(d.branch_to_courier);
      if (branch === null && courier === null) throw new BtsUnavailable('no_price');
      return { branch, courier };
    }
  };
}

// one client per server process (keeps the token between requests)
let shared = null;
export const btsClient = () => (shared ??= createBtsClient());
export const _resetBtsClient = () => { shared = null; };
