import { supabase } from '../../lib/supabase';
import { fetchAllRows } from './shared';

// ============================================
// USERS API
// ============================================

const requestTimeout = () => ({ signal: AbortSignal.timeout?.(15_000) });

export const usersAPI = {
  // Helper function to map database fields to app format
  _mapUserFromDB(user) {
    return {
      ...user,
      telegramId: user.telegram_id,
      photoUrl: user.photo_url,
      bonusPoints: user.bonus_points,
      referralCode: user.referral_code,
      referredBy: user.referred_by,
      totalOrders: user.total_orders,
      role: user.role || 'customer',
      createdAt: user.created_at,
      updatedAt: user.updated_at
    };
  },

  // Get the CALLER'S OWN user row (server, session cookie).
  // The signed-in customer's own row, through the server (/api/me) which takes
  // the identity from the httpOnly session cookie — customers never read
  // `users` directly (RLS: admin only, secure-users.sql). null when signed out.
  // timeout: give up after a while, so that a hanging request does not hold up
  // the cart of the other tabs
  async getSelf({ timeout = false } = {}) {
    const res = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store', ...(timeout && requestTimeout()) });
    if (res.status === 401) return null;
    if (!res.ok) throw new Error(`me: ${res.status}`);
    const { user } = await res.json();
    return user ? this._mapUserFromDB(user) : null;
  },

  // Change the signed-in customer's own cart / favorites / phone / referredBy
  // (the only fields the server accepts). Throws on refusal.
  // customerId: whose page this is. The session may already belong to somebody
  // else (sign-in in another tab); then the server refuses (CUSTOMER_CHANGED).
  async updateSelf(fields, { customerId, ...options } = {}) {
    const res = await fetch('/api/me', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(customerId && { 'X-Ailem-Customer': customerId }) },
      body: JSON.stringify(fields),
      ...options
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.message || `me: ${res.status}`);
      err.code = json.error;
      err.status = res.status;
      throw err;
    }
    return json.user ? {
      ...this._mapUserFromDB(json.user),
      ...(typeof json.referralAttached === 'boolean' ? { referralAttached: json.referralAttached } : {}),
      ...(typeof json.cartOperationApplied === 'boolean' ? { cartOperationApplied: json.cartOperationApplied } : {})
    } : null;
  },

  // Admin: one customer's bonus account for the card in «Foydalanuvchilar» —
  // the whole bonus history, the debts and the numbers of the orders they
  // refer to. bonus_history / bonus_debts are readable by admins only (RLS);
  // for anyone else this returns empty lists.
  async getBonusAccount(userId, { limit = 1000 } = {}) {
    const [hRes, dRes] = await Promise.all([
      supabase.from('bonus_history')
        .select('id, kind, amount, balance_after, debt_id, debt_remaining_after, order_id, source, reason, actor, created_at')
        .eq('user_id', userId)
        .order('id', { ascending: true })
        .limit(limit + 1),
      supabase.from('bonus_debts')
        .select('id, order_id, role, amount, remaining, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: true })
    ]);
    if (hRes.error) throw hRes.error;
    if (dRes.error) throw dRes.error;
    const complete = (hRes.data || []).length <= limit;
    const history = (hRes.data || []).slice(0, limit);
    const debts = dRes.data || [];
    const ids = [...new Set([...history.map(h => h.order_id), ...debts.map(d => d.order_id)].filter(Boolean))];
    let orderNumbers = {};
    if (ids.length) {
      const uuids = ids.filter(id => /^[0-9a-f-]{36}$/i.test(id));
      const res = uuids.length ? await supabase.from('orders').select('id, order_number').in('id', uuids) : { data: [] };
      if (res.error) throw res.error;
      orderNumbers = Object.fromEntries((res.data || []).map(o => [o.id, o.order_number]));
    }
    return { history, debts, orderNumbers, complete };
  },

  // Admin: change a customer's bonus balance by `delta` (server checks admin
  // rights, never below 0, one transaction). Returns { result, old, new }.
  async adjustBonus(userId, delta, reason) {
    const { data, error } = await supabase.rpc('admin_adjust_bonus', {
      p_user_id: userId, p_delta: delta, p_reason: reason || null
    });
    if (error) throw error;
    return data;
  },

  // The signed-in customer's own favorites / cart (through /api/me)
  async mergeGuestFavorites(customerId, guestFavorites) {
    return this.updateSelf({ guestFavorites }, { customerId, ...requestTimeout() });
  },

  // changes: Map of product id -> true (add) / false (remove). Only the changes
  // are the page's own; the list they apply to is always the server's, because
  // the page may not have it yet, or the app has changed it since.
  // Returns the saved list.
  async changeFavorites(customerId, changes) {
    const added = [...changes.keys()].filter(id => changes.get(id));
    let self = added.length ? await this.mergeGuestFavorites(customerId, added) : await this.getSelf({ timeout: true });
    if (self?.id !== customerId) throw new Error('favorites: signed out');
    const kept = (self.favorites ?? []).filter(id => changes.get(String(id)) !== false);
    if (kept.length !== (self.favorites ?? []).length) {
      self = await this.updateSelf({ favorites: kept }, { customerId, ...requestTimeout() });
    }
    return self.favorites;
  },

  // { cart, expectedCartVersion, cartOperationId? }: throws CART_CONFLICT when
  // the account cart is no longer that version (src/utils/cartStore.js)
  async saveCart(change) {
    return this.updateSelf(change, requestTimeout());
  },

  // Get all users (admin)
  async getAll() {
    const data = await fetchAllRows(() => supabase.from('users').select('*').order('created_at', { ascending: false }).order('id'));
    const counts = new Map();
    for (const { referred_by: code } of data) {
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return data.map(user => this._mapUserFromDB({ ...user, referrals: counts.get(user.referral_code) ?? 0 }));
  },

  // Admin: change a user's role on the server (admin_set_user_role): admin
  // check, only 'customer' / 'cashier', and the «Audit tarixi» entry is written
  // in the same transaction — if it cannot be written the role stays.
  // Returns { role, previous, changed }; throws with .code when refused.
  async updateRole(userId, role) {
    const { data, error } = await supabase.rpc('admin_set_user_role', { p_user_id: userId, p_role: role });
    if (error) {
      const err = new Error(error.message || 'role_failed');
      err.code = 'server_error';
      err.cause = error;
      throw err;
    }
    if (data?.result === 'ok' || data?.result === 'unchanged') {
      return { role: data.new, previous: data.old, changed: data.result === 'ok' };
    }
    const err = new Error(`role_${data?.result || 'failed'}`);
    err.code = data?.result || 'failed';
    throw err;
  },
};
