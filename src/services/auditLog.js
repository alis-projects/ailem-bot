import { supabase } from '../lib/supabase';
import { parseAuditJson } from '../utils/auditDisplay';

/**
 * Audit Trail Service
 * Logs all admin actions for accountability and debugging
 */

// Action types for categorization
export const AUDIT_ACTIONS = {
  // Product actions
  PRODUCT_CREATE: 'product.create',
  PRODUCT_UPDATE: 'product.update',
  PRODUCT_DELETE: 'product.delete',
  PRODUCT_COPY: 'product.copy',
  PRODUCT_HIDE: 'product.hide',
  PRODUCT_PUBLISH: 'product.publish',
  CUSTOMER_ANNOUNCEMENT_PUBLISH: 'customer_announcement.publish',

  // Order actions
  ORDER_APPROVE: 'order.approve',
  ORDER_APPROVE_UNDO: 'order.approve_undo',
  ORDER_REJECT: 'order.reject',
  ORDER_RETURN_RECEIVED: 'order.return_received',
  ORDER_SHIP: 'order.ship',
  ORDER_DELIVER: 'order.deliver',
  ORDER_BULK_ACTION: 'order.bulk_action',

  // Category actions
  CATEGORY_CREATE: 'category.create',
  CATEGORY_UPDATE: 'category.update',
  CATEGORY_DELETE: 'category.delete',
  CATEGORY_VISIBILITY: 'category.visibility',
  CATEGORY_REORDER: 'category.reorder',

  // Shipping rate actions
  SHIPPING_RATE_CREATE: 'shipping_rate.create',
  SHIPPING_RATE_UPDATE: 'shipping_rate.update',
  SHIPPING_RATE_DELETE: 'shipping_rate.delete',

  // Pickup point actions
  PICKUP_POINT_CREATE: 'pickup_point.create',
  PICKUP_POINT_UPDATE: 'pickup_point.update',
  PICKUP_POINT_DELETE: 'pickup_point.delete',
  PICKUP_POINT_TOGGLE: 'pickup_point.toggle',
  PICKUP_POINT_ACTIVATE: 'pickup_point.activate',
  ORDER_STOCK_RETURN: 'order.stock_return',
  WALK_IN_UPDATE: 'walk_in.update',
  WALK_IN_DELETE: 'walk_in.delete',
  PICKUP_POINT_DEACTIVATE: 'pickup_point.deactivate',

  // User actions
  USER_UPDATE: 'user.update',
  USER_BONUS_ADJUST: 'user.bonus_adjust',

  // Promotion actions
  PROMOTION_CREATE: 'promotion.create',
  PROMOTION_UPDATE: 'promotion.update',
  PROMOTION_DELETE: 'promotion.delete',

  // Settings actions
  SETTINGS_UPDATE: 'settings.update',
  BONUS_CONFIG_UPDATE: 'bonus_config.update',

  // Review actions
  REVIEW_APPROVE: 'review.approve',
  REVIEW_DELETE: 'review.delete',
  REVIEW_MODERATE: 'review.moderate',
};

// An entry that takes longer than this is reported as not written (the
// action it describes has already succeeded and is never held up by it)
const AUDIT_TIMEOUT_MS = 10000;

/**
 * Log an admin action to the audit trail. Never throws.
 * @returns {Promise<boolean>} true when the entry was written, false when it
 *   failed or did not answer within AUDIT_TIMEOUT_MS
 * @param {Object} params - Audit log parameters
 * @param {string} params.action - Action type from AUDIT_ACTIONS
 * @param {string} params.entityType - Type of entity (product, order, etc.)
 * @param {string} params.entityId - ID of the affected entity
 * @param {Object} params.oldData - Previous state (for updates)
 * @param {Object} params.newData - New state (for creates/updates)
 * @param {Object} params.metadata - Additional context
 */
export const logAuditAction = async ({
  action,
  entityType,
  entityId,
  oldData = null,
  newData = null,
  metadata = {}
}, { timeoutMs = AUDIT_TIMEOUT_MS } = {}) => {
  let timer;
  try {
    // Get current admin user
    const { data: { session } } = await supabase.auth.getSession();
    const adminId = session?.user?.id || 'unknown';
    const adminEmail = session?.user?.email || 'unknown';

    const auditEntry = {
      action,
      entity_type: entityType,
      entity_id: String(entityId),
      admin_id: adminId,
      admin_email: adminEmail,
      old_data: oldData ? JSON.stringify(oldData) : null,
      new_data: newData ? JSON.stringify(newData) : null,
      metadata: JSON.stringify(metadata),
      ip_address: null, // Can be populated server-side if needed
      user_agent: navigator?.userAgent || null,
      created_at: new Date().toISOString()
    };

    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve({ error: new Error('audit log timeout') }), timeoutMs); });
    const { error } = await Promise.race([supabase.from('audit_logs').insert([auditEntry]), timeout]);

    if (error) {
      console.error('Failed to log audit action:', error);
      // Don't throw - audit logging shouldn't break the main operation
      return false;
    }
    console.log(`[AUDIT] ${action} on ${entityType}:${entityId} by ${adminEmail}`);
    return true;
  } catch (err) {
    console.error('Audit logging error:', err);
    // Silent fail - don't break main operations
    return false;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Get audit logs with optional filtering
 */
export const auditLogsAPI = {
  // startDate: inclusive lower bound; endBefore: exclusive upper bound
  // (ISO instants — «Audit tarixi» passes Tashkent day bounds);
  // endDate: inclusive upper bound (kept for other callers)
  async getAll({ limit = 100, offset = 0, action = null, entityType = null, adminEmail = null, startDate = null, endDate = null, endBefore = null } = {}) {
    let query = supabase
      .from('audit_logs')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (action) {
      query = query.eq('action', action);
    }
    if (entityType) {
      query = query.eq('entity_type', entityType);
    }
    if (adminEmail) {
      query = query.ilike('admin_email', `%${adminEmail}%`);
    }
    if (startDate) {
      query = query.gte('created_at', startDate);
    }
    if (endDate) {
      query = query.lte('created_at', endDate);
    }
    if (endBefore) {
      query = query.lt('created_at', endBefore);
    }

    const { data, error, count } = await query;

    if (error) throw error;
    return { data, count };
  },

  async getByEntity(entityType, entityId) {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('*')
      .eq('entity_type', entityType)
      .eq('entity_id', String(entityId))
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data;
  },

  // This snapshot was written in the same transaction as the delete.
  async getDeletedProductSnapshot(productId) {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('old_data, metadata')
      .eq('entity_type', 'product')
      .eq('entity_id', String(productId))
      .eq('action', AUDIT_ACTIONS.PRODUCT_DELETE)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;
    if (parseAuditJson(data?.metadata)?.via !== 'admin_delete_product') return null;
    return parseAuditJson(data.old_data);
  },

  async getByAdmin(adminId, limit = 50) {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('*')
      .eq('admin_id', adminId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return data;
  }
};

/**
 * Uzbek name of an audit action for display (stored action codes unchanged)
 */
const AUDIT_ACTION_LABELS = {
  [AUDIT_ACTIONS.PRODUCT_CREATE]: "Mahsulot qo'shildi",
  [AUDIT_ACTIONS.PRODUCT_UPDATE]: "Mahsulot o'zgartirildi",
  [AUDIT_ACTIONS.PRODUCT_DELETE]: "Mahsulot o'chirildi",
  [AUDIT_ACTIONS.PRODUCT_COPY]: 'Mahsulot nusxalandi',
  [AUDIT_ACTIONS.PRODUCT_HIDE]: 'Mahsulot yashirildi',
  [AUDIT_ACTIONS.PRODUCT_PUBLISH]: "Mahsulot e'lon qilindi",
  [AUDIT_ACTIONS.CUSTOMER_ANNOUNCEMENT_PUBLISH]: "Ilova bildirishnomasi e'lon qilindi",
  [AUDIT_ACTIONS.ORDER_APPROVE]: 'Buyurtma tasdiqlandi',
  [AUDIT_ACTIONS.ORDER_APPROVE_UNDO]: 'Buyurtma tasdig\'i bekor qilindi',
  [AUDIT_ACTIONS.ORDER_REJECT]: 'Buyurtma rad etildi',
  [AUDIT_ACTIONS.ORDER_RETURN_RECEIVED]: 'Qaytarilgan tovar qabul qilindi',
  [AUDIT_ACTIONS.ORDER_SHIP]: "Buyurtma jo'natildi",
  [AUDIT_ACTIONS.ORDER_DELIVER]: 'Buyurtma yetkazildi',
  [AUDIT_ACTIONS.ORDER_BULK_ACTION]: 'Buyurtmalar bilan ommaviy amal',
  [AUDIT_ACTIONS.CATEGORY_CREATE]: "Kategoriya qo'shildi",
  [AUDIT_ACTIONS.CATEGORY_UPDATE]: "Kategoriya o'zgartirildi",
  [AUDIT_ACTIONS.CATEGORY_DELETE]: "Kategoriya o'chirildi",
  [AUDIT_ACTIONS.CATEGORY_VISIBILITY]: "Kategoriya ko'rinishi o'zgartirildi",
  [AUDIT_ACTIONS.CATEGORY_REORDER]: "Kategoriyalar tartibi o'zgartirildi",
  [AUDIT_ACTIONS.SHIPPING_RATE_CREATE]: "Yetkazib berish narxi qo'shildi",
  [AUDIT_ACTIONS.SHIPPING_RATE_UPDATE]: "Yetkazib berish narxi o'zgartirildi",
  [AUDIT_ACTIONS.SHIPPING_RATE_DELETE]: "Yetkazib berish narxi o'chirildi",
  [AUDIT_ACTIONS.PICKUP_POINT_CREATE]: "Olib ketish punkti qo'shildi",
  [AUDIT_ACTIONS.PICKUP_POINT_UPDATE]: "Olib ketish punkti o'zgartirildi",
  [AUDIT_ACTIONS.PICKUP_POINT_DELETE]: "Olib ketish punkti o'chirildi",
  [AUDIT_ACTIONS.PICKUP_POINT_TOGGLE]: "Olib ketish punkti holati o'zgartirildi",
  [AUDIT_ACTIONS.PICKUP_POINT_ACTIVATE]: 'Olib ketish punkti yoqildi',
  [AUDIT_ACTIONS.ORDER_STOCK_RETURN]: 'Omborga qaytarish natijasi',
  [AUDIT_ACTIONS.WALK_IN_UPDATE]: "Do'kon mijozi o'zgartirildi",
  [AUDIT_ACTIONS.WALK_IN_DELETE]: "Do'kon mijozi o'chirildi",
  [AUDIT_ACTIONS.PICKUP_POINT_DEACTIVATE]: "Olib ketish punkti o'chirildi (mijozlarga ko'rinmaydi)",
  [AUDIT_ACTIONS.USER_UPDATE]: "Mijoz ma'lumoti o'zgartirildi",
  [AUDIT_ACTIONS.USER_BONUS_ADJUST]: "Bonus ballari qo'lda o'zgartirildi",
  [AUDIT_ACTIONS.PROMOTION_CREATE]: "Aksiya qo'shildi",
  [AUDIT_ACTIONS.PROMOTION_UPDATE]: "Aksiya o'zgartirildi",
  [AUDIT_ACTIONS.PROMOTION_DELETE]: "Aksiya o'chirildi",
  [AUDIT_ACTIONS.SETTINGS_UPDATE]: "Sozlamalar o'zgartirildi",
  [AUDIT_ACTIONS.BONUS_CONFIG_UPDATE]: "Bonus sozlamalari o'zgartirildi",
  [AUDIT_ACTIONS.REVIEW_APPROVE]: 'Sharh tasdiqlandi',
  [AUDIT_ACTIONS.REVIEW_DELETE]: "Sharh o'chirildi",
  [AUDIT_ACTIONS.REVIEW_MODERATE]: 'Sharh moderatsiya qilindi',
};

export const formatAuditAction = (action) => AUDIT_ACTION_LABELS[action] || action;
