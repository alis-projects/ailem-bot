import { supabase } from '../lib/supabase';
import {
  validateShippingRate,
  imageTypeForExtension,
  validatePickupPoint,
  validateReview,
  validateImageFile,
  IMAGE_UPLOAD_RULES
} from '../utils/validation';
import { DeliveryWriteError } from './api/delivery';
import { fetchAllRows, PUBLIC_REVIEW_COLUMNS } from './api/shared';

export { essentialDataAPI, categoriesAPI, productsAPI, productSaveError, isDefinitiveError } from './api/catalog';
export { pickupPointsAPI, shippingRatesAPI } from './api/delivery';
export { DeliveryWriteError };
export { PUBLIC_REVIEW_COLUMNS, fetchAllRows } from './api/shared';

// ============================================
// USERS API
// ============================================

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

  // Get user by ID
  async getById(userId) {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return null; // Not found
      throw error;
    }
    return this._mapUserFromDB(data);
  },

  // Get the CALLER'S OWN user row (server, session cookie).
  // The signed-in customer's own row, through the server (/api/me) which takes
  // the identity from the httpOnly session cookie — customers never read
  // `users` directly (RLS: admin only, secure-users.sql). null when signed out.
  async getSelf() {
    const res = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 401) return null;
    if (!res.ok) throw new Error(`me: ${res.status}`);
    const { user } = await res.json();
    return user ? this._mapUserFromDB(user) : null;
  },

  // Change the signed-in customer's own cart / favorites / phone / referredBy
  // (the only fields the server accepts). Throws on refusal.
  async updateSelf(fields) {
    const res = await fetch('/api/me', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields)
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.message || `me: ${res.status}`);
      err.code = json.error;
      err.status = res.status;
      throw err;
    }
    return json.user ? this._mapUserFromDB(json.user) : null;
  },

  // Get or create user by email or phone
  async getOrCreateByEmailOrPhone(userData) {
    // Try to find existing user by email or phone
    let query = supabase.from('users').select('*');

    if (userData.email) {
      query = query.eq('email', userData.email);
    } else if (userData.phone) {
      query = query.eq('phone', userData.phone);
    } else {
      throw new Error('Email or phone is required');
    }

    const { data: existingUser } = await query.maybeSingle();

    if (existingUser) return this._mapUserFromDB(existingUser);

    // Create new user
    const newUser = {
      name: userData.name,
      email: userData.email || null,
      phone: userData.phone || null,
      username: userData.username || userData.email || userData.phone,
      referral_code: userData.referralCode,
      bonus_points: 0,
      total_orders: 0
    };

    const { data, error } = await supabase
      .from('users')
      .insert([newUser])
      .select()
      .single();

    if (error) throw error;
    return this._mapUserFromDB(data);
  },

  // Get or create user by Telegram ID (legacy, keeping for compatibility)
  async getOrCreate(telegramUser) {
    // Try to get existing user
    const { data: existingUser } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramUser.telegramId)
      .maybeSingle();

    if (existingUser) {
      // Update existing user with latest Telegram data (name, photo, username might have changed)
      const updates = {
        name: telegramUser.name,
        username: telegramUser.username || existingUser.username,
        photo_url: telegramUser.photoUrl || existingUser.photo_url
      };

      const { data: updatedUser, error: updateError } = await supabase
        .from('users')
        .update(updates)
        .eq('id', existingUser.id)
        .select()
        .single();

      if (updateError) {
        console.error('Failed to update user:', updateError);
        return this._mapUserFromDB(existingUser); // Return existing user if update fails
      }

      return this._mapUserFromDB(updatedUser);
    }

    // Create new user
    const newUser = {
      telegram_id: telegramUser.telegramId,
      name: telegramUser.name,
      phone: telegramUser.phone || '',
      username: telegramUser.username || '',
      photo_url: telegramUser.photoUrl || '',
      referral_code: telegramUser.referralCode,
      referred_by: telegramUser.referredBy || null,
      bonus_points: 0,
      total_orders: 0
    };

    const { data, error } = await supabase
      .from('users')
      .insert([newUser])
      .select()
      .single();

    if (error) throw error;
    return this._mapUserFromDB(data);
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
  async updateFavorites(_userId, favorites) {
    return this.updateSelf({ favorites });
  },

  async updateCart(_userId, cart) {
    return this.updateSelf({ cart });
  },

  // Get all users (admin)
  async getAll() {
    const data = await fetchAllRows(() => supabase.from('users').select('*').order('created_at', { ascending: false }).order('id'));
    return data.map(user => this._mapUserFromDB(user));
  },

  // Get user by ID (duplicate method, keeping for compatibility)
  async getById(userId) {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .single();

    if (error) throw error;
    return this._mapUserFromDB(data);
  },

  // Update user data
  async update(userId, updates) {
    const { data, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', userId)
      .select()
      .single();

    if (error) throw error;
    return this._mapUserFromDB(data);
  },

  // Add favorite product
  async addFavorite(userId, productId) {
    // Get current favorites
    const user = await this.getById(userId);
    const favorites = user.favorites || [];

    if (!favorites.includes(productId)) {
      favorites.push(productId);
      return await this.update(userId, { favorites });
    }

    return user;
  },

  // Remove favorite product
  async removeFavorite(userId, productId) {
    const user = await this.getById(userId);
    const favorites = (user.favorites || []).filter(id => id !== productId);
    return await this.update(userId, { favorites });
  },

  // Increment referral count
  async incrementReferrals(userId) {
    const user = await this.getById(userId);
    const referrals = (user.referrals || 0) + 1;
    return await this.update(userId, { referrals });
  },

  // Get user by referral code
  async getByReferralCode(referralCode) {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('referral_code', referralCode)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        // No user found with this referral code
        return null;
      }
      throw error;
    }
    return data;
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

  // Get users by role
  async getByRole(role) {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('role', role)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return (data || []).map(user => this._mapUserFromDB(user));
  },

  // Get all cashiers
  async getCashiers() {
    return this.getByRole('cashier');
  }
};

// ============================================
// CHECKOUT (server-priced customer orders)
// ============================================

// Customer orders are priced and stored by app/api/orders (service role).
// The browser sends ids, quantities and the delivery choice only.
export class CheckoutError extends Error {
  constructor(code, message, status, quote, details) {
    super(message || code);
    this.name = 'CheckoutError';
    this.code = code;
    this.status = status;
    this.quote = quote || null;
    this.details = details || null;
  }
}

async function postCheckout(path, payload, signal) {
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {})
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw new CheckoutError('ABORTED', 'aborted', 0);
    throw new CheckoutError('NETWORK', "Tarmoq xatosi. Qayta urinib ko'ring", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CheckoutError(data.error || 'SERVER_ERROR', data.message, res.status, data.quote, data.details);
  return data;
}
const postOrders = (payload) => postCheckout('/api/orders', payload);

export const checkoutAPI = {
  // READ-ONLY amounts for the checkout screen (app/api/cart/quote): per-line
  // status, goods subtotal, delivery, bonus, and `total` only for a priceable
  // order. request: { account, items, delivery?: { courier, pickupPointId? }, useBonusPoints }
  async cartQuote(request, { signal } = {}) {
    const { quote } = await postCheckout('/api/cart/quote', request, signal);
    return quote;
  },
  // request: { account, items: [{productId, color, size, quantity}], delivery, useBonusPoints }
  async quote(request, { signal } = {}) {
    const { quote } = await postCheckout('/api/orders', { ...request, mode: 'quote' }, signal);
    return quote;
  },
  // Stores the order only if expectedTotal equals the server total;
  // otherwise throws CheckoutError('TOTAL_MISMATCH') carrying the new quote.
  async create(request, expectedTotal) {
    const { order } = await postOrders({ ...request, mode: 'create', expectedTotal });
    return order;
  }
};

// Build the checkout request from cart items and checkout form data
// account: 'user' for a signed-in customer — the server takes the identity
// from the httpOnly session cookie, never from an id in this request.
export const checkoutAccount = (user) => (user && !user.isGuest && user.telegramId ? 'user' : 'guest');
export const checkoutItems = (cartItems) => (cartItems || []).map(item => ({
  productId: item.id,
  // permanent variant id when the cart line has one; old saved carts send
  // only colour/size and the server resolves them by name
  ...(item.variantId ? { variantId: item.variantId } : {}),
  color: item.selectedColor || null,
  size: item.selectedSize || null,
  quantity: item.quantity
}));

export function buildCheckoutRequest(user, cartItems, checkoutData) {
  return {
    account: checkoutAccount(user),
    items: checkoutItems(cartItems),
    delivery: {
      courier: checkoutData?.courier,
      pickupPointId: checkoutData?.pickupPoint?.id ?? null,
      district: checkoutData?.district || null,
      address: checkoutData?.address || null,
      fullName: checkoutData?.fullName,
      phone: checkoutData?.phone
    },
    useBonusPoints: !!checkoutData?.useBonusPoints
  };
}

// ============================================
// ORDERS API
// ============================================

export const ordersAPI = {
  // Pending orders' numbers and items, fresh from the database (admin only).
  // Used before renaming a variant that unpaid orders may still refer to.
  async getPendingItems() {
    const { data, error } = await supabase
      .from('orders')
      .select('order_number, status, items')
      .eq('status', 'pending');
    if (error) throw error;
    return (data || []).map(o => ({ id: o.order_number, orderNumber: o.order_number, status: o.status, items: o.items }));
  },

  // Helper function to map database fields to app format
  _mapOrderFromDB(order) {
    return {
      ...order,
      // Keep database UUID as dbId for updates
      dbId: order.id,
      // Map order_number to id for display
      id: order.order_number || order.id,
      orderNumber: order.order_number,
      userId: order.user_id,
      userTelegramId: order.user_telegram_id, // Map Telegram ID for notifications
      userName: order.user_name,
      userPhone: order.user_phone,
      deliveryInfo: order.delivery_info,
      bonusDiscount: order.bonus_discount,
      bonusPointsUsed: order.bonus_points_used,
      deliveryFee: order.delivery_fee,
      paymeOrderId: order.payme_order_id,
      paymeTransactionId: order.payme_transaction_id,
      paymeState: order.payme_state ?? null,
      // Refund of a paid order (add-payme-refund.sql)
      refundedAt: order.refunded_at || null,
      refund: order.refund || null,
      returnReceivedAt: order.return_received_at || null,
      // Set by reconcile_payment_reservations(): check this order in the
      // Payme merchant cabinet (stock and bonus stay reserved until then)
      paymeReviewRequiredAt: order.payme_review_required_at || null,
      paymeReviewReason: order.payme_review_reason || null,
      clickOrderId: order.click_order_id,
      // Cash/POS payment fields
      paymentMethod: order.payment_method,
      cashReceived: order.cash_received,
      changeGiven: order.change_given,
      cashierId: order.cashier_id,
      cashierName: order.cashier_name,
      walkInCustomerId: order.walk_in_customer_id,
      walkInCustomerName: order.walk_in_customer_name,
      walkInCustomerPhone: order.walk_in_customer_phone,
      date: order.date || (order.created_at ? new Date(order.created_at).toISOString().split('T')[0] : ''),
      createdAt: order.created_at
    };
  },

  // Get all orders
  async getAll() {
    const data = await fetchAllRows(() => supabase.from('orders').select('*').order('created_at', { ascending: false }).order('id'));

    console.log('📦 Orders fetched from database (first 3):',
      (data || []).slice(0, 3).map(o => ({
        order_number: o.order_number,
        payment_method: o.payment_method,
        status: o.status
      }))
    );

    const mapped = (data || []).map(order => this._mapOrderFromDB(order));

    console.log('📦 Orders after mapping (first 3):',
      mapped.slice(0, 3).map(o => ({
        id: o.id,
        paymentMethod: o.paymentMethod,
        status: o.status
      }))
    );

    return mapped;
  },

  // Get orders by user
  async getByUserId(userId) {
    const { data, error } = await supabase
      .from('orders')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return (data || []).map(order => this._mapOrderFromDB(order));
  },

  // Get single order
  async getById(id) {
    // Check if ID looks like a UUID (contains dashes in UUID pattern)
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

    let data, error;

    if (isUUID) {
      // Query by UUID id field
      const result = await supabase
        .from('orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      data = result.data;
      error = result.error;
    } else {
      // Query by order_number field (human-readable ID like "ORD-123-456")
      const result = await supabase
        .from('orders')
        .select('*')
        .eq('order_number', id)
        .maybeSingle();

      data = result.data;
      error = result.error;
    }

    if (error) throw error;
    if (!data) throw new Error(`Order not found: ${id}`);

    return this._mapOrderFromDB(data);
  },

  // ---- Own-data reads for anon/customer contexts (RLS blocks blanket SELECT) ----

  // The signed-in customer's own orders, through the server (/api/me/orders).
  async getUserOrdersSelf() {
    const res = await fetch('/api/me/orders', { credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 401) return [];
    if (!res.ok) throw new Error(`me/orders: ${res.status}`);
    const { orders } = await res.json();
    return (orders || []).map(order => this._mapOrderFromDB(order));
  },

  // One order by ref (order_number or UUID) — payment-status polling. The
  // server returns the whole order to its owner (session), the status and
  // amounts to whoever has the order's status token (handed out when the
  // order was created, also in the Payme return link), and to anyone else
  // only the order number and status. → mapped order + .access
  async getSelfByRef(ref, statusToken = null) {
    const res = await fetch(`/api/orders/status?ref=${encodeURIComponent(String(ref))}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: statusToken ? { 'x-order-token': statusToken } : {}
    });
    if (res.status === 404) throw new Error(`Order not found: ${ref}`);
    if (!res.ok) throw new Error(`orders/status: ${res.status}`);
    const { order, access } = await res.json();
    return { ...this._mapOrderFromDB(order), access: access || 'public' };
  },

  // A cashier's own POS orders (CashierMode today's-sales). Uses get_cashier_orders RPC.
  async getCashierOrders(cashierId) {
    const { data, error } = await supabase.rpc('get_cashier_orders', { p_cashier_id: cashierId });
    if (error) throw error;
    return (data || []).map(order => this._mapOrderFromDB(order));
  },

  // Create order
  async create(order) {
    // Generate UUID for id field - with fallback for environments without crypto.randomUUID
    const uuid = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    // Transform app fields to database fields
    const dbOrder = {
      id: uuid, // Generate UUID for primary key
      order_number: order.id, // Store human-readable ID in order_number field
      user_id: order.userId,
      user_telegram_id: order.userTelegramId || null, // Add Telegram ID for notifications
      user_name: order.userName,
      user_phone: order.userPhone,
      items: order.items, // JSONB field
      delivery_info: order.deliveryInfo, // JSONB field
      courier: order.courier,
      subtotal: order.subtotal,
      bonus_discount: order.bonusDiscount || 0,
      bonus_points_used: order.bonusPointsUsed || 0,
      delivery_fee: order.deliveryFee,
      total: order.total,
      payme_order_id: order.paymeOrderId || null,
      click_order_id: order.clickOrderId || null, // Click order ID
      status: order.status || 'pending',
      // Cash/POS payment fields
      payment_method: order.payment_method || null,
      cash_received: order.cash_received || null,
      change_given: order.change_given || null,
      cashier_id: order.cashier_id || null,
      cashier_name: order.cashier_name || null,
      walk_in_customer_id: order.walk_in_customer_id || null,
      walk_in_customer_name: order.walk_in_customer_name || null,
      walk_in_customer_phone: order.walk_in_customer_phone || null
      // created_at is auto-generated by Supabase with default value
    };

    console.log('📤 Creating order in Supabase:', dbOrder);

    // No .select(): anon may insert orders but not read them back (SELECT was
    // revoked for customer privacy), and asking for the inserted row makes the
    // whole insert fail with 42501. Every key is generated here, so the order
    // is rebuilt from what was sent — only after the insert succeeded.
    const { error } = await supabase
      .from('orders')
      .insert([dbOrder]);

    if (error) {
      console.error('❌ Failed to create order:', error);
      throw error;
    }

    console.log('✅ Order created successfully:', dbOrder.id);

    // Map database fields back to app format
    return this._mapOrderFromDB({ ...dbOrder, created_at: new Date().toISOString() });
  },

  // Admin approval in one DB transaction (supabase-migrations/add-admin-approve-order.sql).
  // ref: order UUID or order number. Returns the function result object.
  async approveAsAdmin(ref) {
    const { data, error } = await supabase.rpc('admin_approve_order', { p_ref: String(ref) });
    if (error) throw error;
    return data;
  },


  // Admin rejection in the database (add-admin-approve-order.sql): refuses
  // orders that were already processed. Returns the function result object.
  async rejectAsAdmin(ref) {
    const { data, error } = await supabase.rpc('admin_reject_order', { p_ref: String(ref) });
    if (error) throw error;
    return data;
  },

  // The goods of a refunded, already shipped order came back: return them to
  // stock once (admin_confirm_return, add-payme-refund.sql). Returns the result.
  // Bonus operations of one order (bonus_history) and the debts they touch
  // (bonus_debts) — admins only (RLS)
  async getBonusRecords(orderDbId) {
    const { data: history, error } = await supabase
      .from('bonus_history')
      .select('id, user_id, kind, amount, debt_id, balance_after, debt_remaining_after, created_at')
      .eq('order_id', String(orderDbId))
      .order('id');
    if (error) throw error;
    const debtIds = [...new Set((history || []).map(h => h.debt_id).filter(Boolean))];
    let debts = [];
    if (debtIds.length) {
      const res = await supabase.from('bonus_debts').select('id, user_id, order_id, role, amount, remaining, created_at').in('id', debtIds);
      if (res.error) throw res.error;
      debts = res.data || [];
    }
    const orderIds = [...new Set(debts.map(d => d.order_id))];
    let numbers = {};
    if (orderIds.length) {
      const res = await supabase.from('orders').select('id, order_number').in('id', orderIds);
      numbers = Object.fromEntries((res.data || []).map(o => [o.id, o.order_number]));
    }
    // when the bonus history started (orders older than this have no history)
    let historyStart = null;
    const { data: first } = await supabase.from('bonus_history').select('created_at').order('created_at', { ascending: true }).limit(1);
    if (first && first[0]) historyStart = first[0].created_at;
    return { history: history || [], debts: debts.map(d => ({ ...d, orderNumber: numbers[d.order_id] || d.order_id })), historyStart };
  },

  // Recorded status changes of one order (order_status_events) — admins only
  async getStatusEvents(orderDbId) {
    const { data, error } = await supabase
      .from('order_status_events')
      .select('from_status, to_status, at, actor')
      .eq('order_id', String(orderDbId))
      .order('at');
    if (error) throw error;
    return data || [];
  },

  async confirmReturn(ref) {
    const { data, error } = await supabase.rpc('admin_confirm_return', { p_ref: String(ref) });
    if (error) throw error;
    return data;
  },

  // Admin: «Jo'natildi» / «Yetkazildi». The database allows only
  // approved → shipped → delivered and refuses when the order is no longer in
  // `expected` (admin_set_order_status). Returns { result, status, ... }:
  // ok / already / status_changed / not_allowed / not_found / forbidden.
  async setStatus(ref, expected, status) {
    const { data, error } = await supabase.rpc('admin_set_order_status', {
      p_ref: String(ref), p_expected: expected ?? null, p_status: status
    });
    if (error) throw error;
    return data;
  },

  // Delete order
  async delete(id) {
    const { error } = await supabase
      .from('orders')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }
};

// ============================================
// REVIEWS API
// ============================================

export const reviewsAPI = {
  // Helper function to map database fields to app format
  _mapReviewFromDB(review) {
    return {
      ...review,
      productName: review.products?.name || "Noma'lum mahsulot",
      productImage: review.products?.image || null,
      date: review.created_at ? new Date(review.created_at).toISOString() : new Date().toISOString(),
      userId: review.user_id,
      productId: review.product_id,
      orderId: review.order_id,
      userName: review.user_name,
      createdAt: review.created_at
    };
  },

  // Get all reviews
  async getAll() {
    const { data, error } = await supabase
      .from('reviews')
      .select(`
        *,
        products:product_id (name, image)
      `)
      .order('created_at', { ascending: false });

    if (error) throw error;

    // Transform data to include product name, image and mapped fields
    return data.map(review => this._mapReviewFromDB(review));
  },

  // Get reviews by product
  async getByProductId(productId) {
    const { data, error } = await supabase
      .from('reviews')
      .select('*')
      .eq('product_id', productId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data.map(review => this._mapReviewFromDB(review));
  },

  // Get approved reviews by product
  async getApprovedByProductId(productId) {
    const { data, error } = await supabase
      .from('reviews')
      .select(PUBLIC_REVIEW_COLUMNS)
      .eq('product_id', productId)
      .eq('approved', true)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data.map(review => this._mapReviewFromDB(review));
  },

  // Customer: submit a review through the server (/api/reviews). The server
  // takes the author from the session, checks the purchase and stores it as
  // waiting for moderation. Throws with .code (login_required,
  // purchase_required, already_reviewed, invalid_*).
  async submit({ productId, orderId, rating, comment, photoIds = [] }) {
    const res = await fetch('/api/reviews', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, orderId, rating, comment, photoIds })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.error || `reviews: ${res.status}`);
      err.code = json.error;
      err.status = res.status;
      throw err;
    }
    return this._mapOwnReview(json.review);
  },

  // Customer: upload one photo for a review of this product (server checks
  // the session, the right to review, size and real format). → { id, url }
  // Throws with .code (login_required, purchase_required, already_reviewed,
  // too_large, unsupported_type, too_many_photos, failed).
  async uploadPhoto(file, productId) {
    const form = new FormData();
    form.append('productId', productId);
    form.append('file', file);
    const res = await fetch('/api/review-photos', { method: 'POST', credentials: 'same-origin', body: form });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.error || `review-photos: ${res.status}`);
      err.code = json.error || (res.status === 413 ? 'too_large' : 'failed');
      err.status = res.status;
      throw err;
    }
    return json.photo;
  },

  // Customer: own reviews incl. those waiting for moderation ([] when signed out)
  // What the product page's review block shows this visitor (same rule as
  // POST /api/reviews): 'login' | 'can_write' | 'pending' | 'published' |
  // 'not_received'. Throws when the state is unknown (network / server).
  async getEligibility(productId) {
    const res = await fetch(`/api/reviews/eligibility?productId=${encodeURIComponent(productId)}`, { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error(`reviews/eligibility: ${res.status}`);
    const { state } = await res.json();
    if (!['login', 'can_write', 'pending', 'published', 'not_received'].includes(state)) throw new Error('reviews/eligibility: bad state');
    return state;
  },

  async getMine() {
    const res = await fetch('/api/me/reviews', { credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 401) return [];
    if (!res.ok) throw new Error(`me/reviews: ${res.status}`);
    const { reviews } = await res.json();
    return (reviews || []).map(r => this._mapOwnReview(r));
  },

  _mapOwnReview(r) {
    return {
      ...r,
      productName: r.product_name || "Noma'lum mahsulot",
      productImage: r.product_image || null,
      date: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
      userId: r.user_id,
      productId: r.product_id,
      orderId: r.order_id,
      userName: r.user_name,
      createdAt: r.created_at
    };
  },

  // Create review (direct insert — admin tooling only; customers use submit)
  async create(review) {
    // Validate review data
    validateReview(review);

    const { data, error } = await supabase
      .from('reviews')
      .insert([review])
      .select()
      .single();

    if (error) throw error;
    return this._mapReviewFromDB(data);
  },

  // Approve / delete a review (admins). The server function changes the
  // review and writes the «Audit tarixi» row in one transaction.
  // → 'ok' | 'already_approved' (approve) | 'not_found' | 'forbidden'
  async approve(id) {
    const { data, error } = await supabase.rpc('admin_approve_review', { p_review_id: id });
    if (error) throw error;
    return data?.result || 'failed';
  },

  async delete(id) {
    const { data, error } = await supabase.rpc('admin_delete_review', { p_review_id: id });
    if (error) throw error;
    return data?.result || 'failed';
  }
};

// ============================================
// STORAGE API (Image Upload)
// ============================================

// Extract storage path from full Supabase URL
// e.g. "https://xxx.supabase.co/storage/v1/object/public/product-images/products/123.jpg" → "products/123.jpg"
export const extractStoragePath = (url) => {
  if (!url) return null;
  const marker = '/product-images/';
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return url.substring(idx + marker.length);
};

// Like extractStoragePath, but only for objects in THIS project's public
// product-images bucket. Foreign URLs that merely contain "/product-images/"
// return null so they are never deleted.
export const extractOwnedStoragePath = (url, bucket = 'product-images') => {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  if (!url || !base) return null;
  const prefix = `${base}/storage/v1/object/public/${bucket}/`;
  if (!url.startsWith(prefix)) return null;
  let path;
  try {
    path = decodeURIComponent(url.slice(prefix.length).split(/[?#]/)[0]);
  } catch {
    return null; // malformed encoding: never treat as ours
  }
  if (!path || path.split('/').includes('..')) return null;
  return path;
};

export const storageAPI = {
  // Upload image to Supabase Storage. `rules` = { types, maxBytes } (see IMAGE_UPLOAD_RULES)
  async uploadImage(file, folder = 'products', bucket = 'product-images', rules = IMAGE_UPLOAD_RULES.default) {
    validateImageFile(file, rules);
    try {
      // Generate unique filename
      const fileExt = file.name.split('.').pop().toLowerCase();
      const fileName = `${folder}/${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;

      console.log(`📤 Uploading to Supabase Storage: ${bucket}/${fileName}`);
      console.log(`📄 File type: ${file.type}, Extension: ${fileExt}`);

      // Content type = what validateImageFile accepted: some browsers report
      // an empty type (e.g. HEIC), then the extension decides. An empty type
      // would be refused by the bucket's allowed_mime_types
      // (restrict-product-images-bucket.sql).
      const contentType = fileExt === 'svg' ? 'image/svg+xml' : (file.type || imageTypeForExtension(fileExt));

      // Upload file
      const { data, error } = await supabase.storage
        .from(bucket)
        .upload(fileName, file, {
          cacheControl: '3600',
          upsert: false,
          contentType: contentType
        });

      if (error) {
        console.error('❌ Supabase upload error:', error);
        console.error('Error details:', {
          message: error.message,
          statusCode: error.statusCode,
          error: error.error
        });
        // Provide user-friendly error messages
        if (error.message?.includes('Bucket not found')) {
          throw new Error('Storage bucket not configured. Please create "product-images" bucket in Supabase.');
        }
        if (error.message?.includes('not allowed') || error.statusCode === 403) {
          throw new Error('Storage permission denied. Check Supabase storage policies.');
        }
        if (error.message?.includes('JWT') || error.message?.includes('token')) {
          throw new Error('Session expired. Please refresh the page.');
        }
        throw new Error(error.message || 'Upload failed');
      }

      // Get public URL
      const { data: { publicUrl } } = supabase.storage
        .from(bucket)
        .getPublicUrl(fileName);

      console.log('✅ Image uploaded successfully:', publicUrl);

      return {
        path: fileName,
        url: publicUrl,
        bucket: bucket
      };
    } catch (err) {
      console.error('❌ Failed to upload image:', err);
      throw err;
    }
  },

  // Upload product image to public bucket
  async uploadProductImage(file, rules) {
    return await this.uploadImage(file, 'products', 'product-images', rules);
  },

  // Category images go to their own folder with stricter rules
  async uploadCategoryImage(file) {
    return await this.uploadImage(file, 'categories', 'product-images', IMAGE_UPLOAD_RULES.category);
  },

  // Reference status of a storage URL by canonical object identity
  // (bucket + decoded path; query strings/encodings ignored), checked in the
  // database (storage_reference_status RPC). Returns
  // { status: 'referenced' | 'unreferenced' | 'unknown', bucket, path }.
  // Any error or unexpected answer is 'unknown' — never 'unreferenced'.
  async referenceStatus(url) {
    try {
      const { data, error } = await supabase.rpc('storage_reference_status', { p_url: url });
      if (error || !data || !['referenced', 'unreferenced', 'unknown'].includes(data.status)) {
        return { status: 'unknown', bucket: null, path: null };
      }
      return { status: data.status, bucket: data.bucket ?? null, path: data.path ?? null };
    } catch {
      return { status: 'unknown', bucket: null, path: null };
    }
  },

  // Upload multiple images
  async uploadMultipleImages(files, folder = 'products') {
    const uploadPromises = Array.from(files).map(file =>
      this.uploadImage(file, folder)
    );
    return await Promise.all(uploadPromises);
  },

  // Delete image from Supabase Storage
  async deleteImage(path) {
    try {
      console.log('🗑️ Deleting image from Supabase Storage:', path);

      const { data, error } = await supabase.storage
        .from('product-images')
        .remove([path]);

      if (error) throw error;
      // Storage reports success with an empty list when nothing was removed
      // (object missing, or refused by a storage policy)
      if (Array.isArray(data) && data.length === 0) {
        throw Object.assign(new Error('Rasm o\'chirilmadi'), { code: 'storage_not_removed' });
      }

      console.log('✅ Image deleted successfully');
    } catch (err) {
      console.error('❌ Failed to delete image:', err);
      throw err;
    }
  },

  // Get public URL for existing image
  getPublicUrl(path) {
    const { data: { publicUrl } } = supabase.storage
      .from('product-images')
      .getPublicUrl(path);

    return publicUrl;
  }
};

// ============================================
// APP SETTINGS API
// ============================================

export const settingsAPI = {
  // Storefront settings (banners, sale banner, countdown). Customers may read
  // only these columns (secure-app-settings.sql); bonus percentages and the
  // inventory threshold are admin-only and come from getAdminSettings().
  async getSettings() {
    const { data, error } = await supabase
      .from('app_settings')
      .select('id, banners, sale_banner, sale_timer')
      .eq('id', 1)
      .single();

    // A failed read throws: callers keep what they already show (HomePage
    // keeps its cached banners). It used to return an English «Summer Sale»
    // banner and an expired timer, which the home page then cached.
    if (error) throw error;

    return {
      banners: data.banners || (data.sale_banner ? [data.sale_banner] : []),
      sale_banner: data.sale_banner,
      sale_timer: data.sale_timer
    };
  },

  // Admin: every setting (server checks admin rights: admin_get_settings).
  // Throws on refusal — the caller must not fall back to defaults and then
  // save them over the real values.
  async getAdminSettings() {
    const { data, error } = await supabase.rpc('admin_get_settings');
    if (error) throw error;
    if (data?.result !== 'ok' || !data.settings) {
      const err = new Error(`settings_${data?.result || 'failed'}`);
      err.code = data?.result || 'failed';
      throw err;
    }
    const s = data.settings;
    return {
      banners: s.banners || (s.sale_banner ? [s.sale_banner] : []),
      sale_banner: s.sale_banner,
      sale_timer: s.sale_timer,
      bonus_config: s.bonus_config || null,
      inventory: s.inventory || null
    };
  },

  // Admin: change settings on the server (admin_update_settings: admin check,
  // validation, audit row in the same transaction). Returns the saved row.
  async _adminUpdate(changes) {
    const { data, error } = await supabase.rpc('admin_update_settings', { p_changes: changes });
    if (error) throw error;
    if (data?.result !== 'ok') {
      const err = new Error(`settings_${data?.result || 'failed'}${data?.field ? `:${data.field}` : ''}`);
      err.code = data?.result || 'failed';
      err.field = data?.field || null;
      throw err;
    }
    return data.settings;
  },

  // Update banners array (new format)
  async updateBanners(banners) {
    return (await this._adminUpdate({ banners })).banners;
  },

  // Update single banner settings (legacy support)
  async updateBanner(banner) {
    return (await this._adminUpdate({ sale_banner: banner })).sale_banner;
  },

  // Update timer settings
  async updateTimer(timer) {
    return (await this._adminUpdate({ sale_timer: timer })).sale_timer;
  },

  // Update bonus configuration ({ purchaseBonus, referralCommission }, 0..100)
  async updateBonusConfig(bonusConfig) {
    return (await this._adminUpdate({ bonus_config: bonusConfig })).bonus_config;
  },

  // Update inventory settings ({ low_stock_threshold })
  async updateInventorySettings(inventorySettings) {
    return (await this._adminUpdate({ inventory: inventorySettings })).inventory;
  }
};

// ============================================
// MIGRATION HELPERS
// ============================================

export const migrationAPI = {
  // Migrate products from localStorage to Supabase
  async migrateProducts(products) {
    // Transform products to match database schema
    const productsToInsert = products.map(product => ({
      name: product.name,
      description: product.description,
      price: product.price,
      original_price: product.originalPrice || null,
      category_name: product.category,
      image: product.image,
      images: product.images || [product.image],
      stock: product.stock,
      badge: product.badge || null,
      material: product.material || null,
      colors: product.colors || [],
      sizes: product.sizes || [],
      tags: product.tags || [],
      rating: product.rating || 0,
      review_count: product.reviewCount || 0
    }));

    const { data, error } = await supabase
      .from('products')
      .insert(productsToInsert)
      .select();

    if (error) throw error;
    return data;
  }
};

// ============================================
// REFERRALS API
// ============================================

export const referralsAPI = {
  // Create a new referral when a user signs up with a referral code
  async createReferral(referrerId, referredId, referralCode) {
    const { data, error } = await supabase
      .from('referrals')
      .insert([{
        referrer_id: referrerId,
        referred_id: referredId,
        referral_code: referralCode,
        status: 'pending'
      }])
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  // Get all referrals for a user (as referrer)
  async getUserReferrals(userId) {
    const { data, error } = await supabase
      .from('referrals')
      .select(`
        *,
        referred:referred_id (
          id,
          name,
          telegram_id,
          created_at
        )
      `)
      .eq('referrer_id', userId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data;
  },

  // Get referral stats for a user
  async getReferralStats(userId) {
    const { data, error } = await supabase
      .from('referrals')
      .select('status, reward_amount')
      .eq('referrer_id', userId);

    if (error) throw error;

    const stats = {
      total: data.length,
      pending: data.filter(r => r.status === 'pending').length,
      completed: data.filter(r => r.status === 'completed').length,
      rewarded: data.filter(r => r.status === 'rewarded').length,
      totalEarnings: data
        .filter(r => r.status === 'rewarded')
        .reduce((sum, r) => sum + (r.reward_amount || 0), 0)
    };

    return stats;
  },

  // Check if user was referred
  async getUserReferralInfo(userId) {
    const { data, error } = await supabase
      .from('referrals')
      .select(`
        *,
        referrer:referrer_id (
          id,
          name,
          referral_code
        )
      `)
      .eq('referred_id', userId)
      .single();

    if (error && error.code !== 'PGRST116') throw error; // PGRST116 = no rows
    return data;
  },

  // Generate share link for product
  generateShareLink(botUsername, userId, productId = null) {
    const user = userId;
    // Format: /start=ref_USERID or /start=ref_USERID_prod_PRODUCTID
    const param = productId
      ? `ref_${user}_prod_${productId}`
      : `ref_${user}`;

    return `https://t.me/${botUsername}?start=${param}`;
  }
};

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

  // Get all active notifications for a user
  async getUserNotifications(userId) {
    const { data, error } = await supabase
      .from('stock_notifications')
      .select(`
        *,
        product:products (
          id,
          name,
          image,
          price
        )
      `)
      .eq('user_id', userId)
      .eq('notified', false)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data || [];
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

// ============================================
// WALK-IN CUSTOMERS API
// ============================================

export const walkInCustomersAPI = {
  // Get all walk-in customers
  async getAll() {
    const { data, error } = await supabase
      .from('walk_in_customers')
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  // Search customers by phone or name
  async search(query) {
    if (!query || query.length < 2) return [];

    const { data, error } = await supabase
      .from('walk_in_customers')
      .select('*')
      .or(`phone.ilike.%${query}%,name.ilike.%${query}%`)
      .order('updated_at', { ascending: false })
      .limit(10);

    if (error) throw error;
    return data || [];
  },

  // Get customer by phone (exact match)
  async getByPhone(phone) {
    const { data, error } = await supabase
      .from('walk_in_customers')
      .select('*')
      .eq('phone', phone)
      .maybeSingle();

    if (error) throw error;
    return data;
  },

  // Get customer by ID
  async getById(id) {
    const { data, error } = await supabase
      .from('walk_in_customers')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;
    return data;
  },

  // Create new walk-in customer
  async create(customer) {
    if (!customer.name || !customer.phone) {
      throw new Error('Name and phone are required');
    }

    const { data, error } = await supabase
      .from('walk_in_customers')
      .insert([{
        name: customer.name,
        phone: customer.phone,
        notes: customer.notes || null
      }])
      .select()
      .single();

    if (error) {
      // Handle duplicate phone number
      if (error.code === '23505') {
        throw new Error('Bu telefon raqami bilan mijoz mavjud');
      }
      throw error;
    }
    return data;
  },

  // Update customer info
  async update(id, updates) {
    const dbUpdates = {};
    if (updates.name !== undefined) dbUpdates.name = updates.name;
    if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
    if (updates.notes !== undefined) dbUpdates.notes = updates.notes;

    const { data, error } = await supabase
      .from('walk_in_customers')
      .update(dbUpdates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error('Bu telefon raqami bilan boshqa mijoz mavjud');
      }
      throw error;
    }
    return data;
  },

  // Delete customer
  async delete(id) {
    const { error } = await supabase
      .from('walk_in_customers')
      .delete()
      .eq('id', id);

    if (error) throw error;
  },

  // Update customer stats after order (called after checkout)
  async updateStatsAfterOrder(phone, orderTotal) {
    const { error } = await supabase.rpc('update_walk_in_customer_stats', {
      p_phone: phone,
      p_order_total: orderTotal
    });

    if (error) {
      console.error('Failed to update walk-in customer stats:', error);
      // Don't throw - this is a non-critical operation
    }
  }
};

// UZUM click analytics
export const uzumClicksAPI = {
  async track(productId) {
    await supabase.from('uzum_clicks').insert([{ product_id: productId }]);
  },

  async getStats() {
    // admin only (secure-uzum-clicks.sql); every page, not the first 1000
    const data = await fetchAllRows(() => supabase.from('uzum_clicks').select('product_id, clicked_at').order('id'));

    // Aggregate by product
    const stats = {};
    (data || []).forEach(click => {
      if (!stats[click.product_id]) {
        stats[click.product_id] = { count: 0, lastClicked: click.clicked_at };
      }
      stats[click.product_id].count++;
      if (click.clicked_at > stats[click.product_id].lastClicked) {
        stats[click.product_id].lastClicked = click.clicked_at;
      }
    });
    return stats;
  }
};
