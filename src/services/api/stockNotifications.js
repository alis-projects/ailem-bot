import { supabase } from '../../lib/supabase';

// ============================================
// STOCK NOTIFICATIONS API
// ============================================

const normVariant = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim().toLowerCase());
// does a «Omborda bo'lganda xabar bering» request match the restocked variant?
export function subscriptionMatches(row, variantColor = null, variantSize = null) {
  const color = normVariant(variantColor);
  const size = normVariant(variantSize);
  if (color === null && size === null) return true;            // product without variants
  const rc = normVariant(row?.variant_color);
  const rs = normVariant(row?.variant_size);
  return (rc === null || rc === color) && (rs === null || rs === size);
}

export const stockNotificationsAPI = {
  // The signed-in customer's own subscriptions go through the server
  // (/api/stock-notifications): it takes the customer from the session
  // cookie. `userId` is kept in the signatures for the callers and ignored.
  async _self(method, productId, variantColor, variantSize) {
    const target = { productId, color: variantColor ?? null, size: variantSize ?? null };
    const url = method === 'GET'
      ? `/api/stock-notifications?${new URLSearchParams({ product_id: productId, ...(target.color ? { color: target.color } : {}), ...(target.size ? { size: target.size } : {}) })}`
      : '/api/stock-notifications';
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(target)
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.error || `stock-notifications: ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return json;
  },

  // Subscribe the signed-in customer
  async subscribe(_userId, productId, variantColor = null, variantSize = null) {
    const r = await this._self('POST', productId, variantColor, variantSize);
    return { alreadySubscribed: !!r.alreadySubscribed };
  },

  // Unsubscribe the signed-in customer
  async unsubscribe(_userId, productId, variantColor = null, variantSize = null) {
    await this._self('DELETE', productId, variantColor, variantSize);
    return true;
  },

  // Is the signed-in customer subscribed?
  async isSubscribed(_userId, productId, variantColor = null, variantSize = null) {
    const r = await this._self('GET', productId, variantColor, variantSize);
    return !!r.subscribed;
  },

  // Get all users waiting for a specific product/variant
  // Waiting customers for a product, or for one variant of it.
  // Variant restock: requests for that colour + size, and requests that did
  // not name a colour / size (any variant will do). Before: a variant with no
  // size sent variant_size=eq.undefined and nobody was notified.
  async getSubscribersForProduct(productId, variantColor = null, variantSize = null) {
    const { data, error } = await supabase
      .from('stock_notifications')
      .select(`
        *,
        user:users (
          id,
          telegram_id,
          name
        )
      `)
      .eq('product_id', productId)
      .eq('notified', false);
    if (error) throw error;
    return (data || []).filter(row => subscriptionMatches(row, variantColor, variantSize));
  },

  // Mark notifications as sent
  async markAsNotified(notificationIds) {
    const { error } = await supabase
      .from('stock_notifications')
      .update({ notified: true })
      .in('id', notificationIds);

    if (error) throw error;
    return true;
  }
};
