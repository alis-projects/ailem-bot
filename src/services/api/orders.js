import { supabase } from '../../lib/supabase';
import { fetchAllRows } from './shared';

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
  // customerId: whose page this is; the server refuses (CUSTOMER_CHANGED) when
  // somebody else is signed in now.
  async getUserOrdersSelf(customerId) {
    const res = await fetch('/api/me/orders', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Ailem-Customer': customerId } });
    if (res.status === 401) return [];
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({}));
      throw Object.assign(new Error(`me/orders: ${res.status}`), { code: error });
    }
    const { orders } = await res.json();
    return (orders || []).map(order => this._mapOrderFromDB(order));
  },

  // One order by ref (order_number or UUID) — payment-status polling. The
  // server returns the whole order to its owner (session), the status and
  // amounts to whoever has the order's status token (handed out when the
  // order was created, also in the Payme return link), and to anyone else
  // only the order number and status. → mapped order + .access
  // customerId: whose page this is (null for a guest); the owner's session
  // counts only when it is the same customer.
  async getSelfByRef(ref, statusToken = null, customerId = null) {
    const res = await fetch(`/api/orders/status?ref=${encodeURIComponent(String(ref))}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { ...(statusToken && { 'x-order-token': statusToken }), ...(customerId && { 'X-Ailem-Customer': customerId }) }
    });
    if (res.status === 404) throw new Error(`Order not found: ${ref}`);
    if (!res.ok) throw new Error(`orders/status: ${res.status}`);
    const { order, access } = await res.json();
    return { ...this._mapOrderFromDB(order), access: access || 'public' };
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

  // Admin approval in one DB transaction (supabase-migrations/guard-unpaid-order-approval.sql).
  // ref: order UUID or order number; reason: why it is approved without an
  // online payment (journal). Returns the function result object.
  async approveAsAdmin(ref, reason) {
    const { data, error } = await supabase.rpc('admin_approve_order', { p_ref: String(ref), p_reason: reason });
    if (error) throw error;
    if (data?.result === 'approved') {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        if (token) {
          const response = await fetch('/api/admin/inventory-alerts', {
            method: 'POST', headers: { Authorization: `Bearer ${token}` }
          });
          if (!response.ok) console.error('Inventory alert dispatch failed:', response.status);
        }
      } catch (error) {
        console.error('Inventory alert dispatch failed:', error);
      }
    }
    return data;
  },

  // Undo of a manual approval before shipping (admin_undo_approval): stock and
  // bonuses go back once, the order becomes 'rejected'. Returns the result.
  async undoApproval(ref, reason) {
    const { data, error } = await supabase.rpc('admin_undo_approval', { p_ref: String(ref), p_reason: reason });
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

  async getAnalyticsEvidence({ includeBonus }) {
    const [approvals, bonusHistory] = await Promise.all([
      fetchAllRows(() => supabase.from('order_status_events').select('order_id, at')
        .eq('to_status', 'approved').order('id')),
      includeBonus ? fetchAllRows(() => supabase.from('bonus_history').select('order_id, kind, amount, created_at')
        .in('kind', ['bonus_reserved', 'earned']).order('id')) : []
    ]);
    return { approvals, bonusHistory };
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
