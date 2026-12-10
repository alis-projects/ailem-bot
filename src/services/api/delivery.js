import { supabase } from '../../lib/supabase';

// ============================================
// PICKUP POINTS API
// ============================================

export const pickupPointsAPI = {
  // Helper function to map database fields to app format
  _mapPickupPointFromDB(point) {
    return {
      id: point.id,
      courierService: point.courier_service,
      state: point.state,
      city: point.city,
      address: point.address,
      workingHours: point.working_hours,
      phone: point.phone,
      active: point.active && point.is_active !== false
    };
  },

  // Get all active pickup points
  async getAll() {
    const { data, error } = await supabase
      .from('pickup_points')
      .select('*')
      .eq('active', true)
      .order('courier_service');

    if (error) throw error;

    return (data || []).map(point => this._mapPickupPointFromDB(point));
  },

  // Get all pickup points (including inactive - for admin)
  async getAllIncludingInactive() {
    const { data, error } = await supabase
      .from('pickup_points')
      .select('*')
      .order('courier_service');

    if (error) throw error;

    return (data || []).map(point => this._mapPickupPointFromDB(point));
  },

  // Get pickup points by courier service
  async getByCourier(courierService) {
    const { data, error } = await supabase
      .from('pickup_points')
      .select('*')
      .eq('courier_service', courierService)
      .eq('active', true)
      .order('city');

    if (error) throw error;

    return (data || []).map(point => this._mapPickupPointFromDB(point));
  },

  // Create (no id) / edit / switch on-off through admin_save_pickup_point:
  // validated, saved and written to «Audit tarixi» in one transaction
  // (add-delivery-admin-rpcs.sql). Only the given fields change.
  // → the point as saved, plus hasRate (false: no shipping price for its
  //   courier and region — checkout would charge 0 for delivery)
  async save(id, point) {
    const data = {};
    for (const k of ['courierService', 'state', 'city', 'address', 'workingHours', 'phone', 'active']) {
      if (point?.[k] !== undefined) data[k] = point[k];
    }
    const res = await deliveryRpc('admin_save_pickup_point', { p_id: id || null, p_data: data });
    return { ...this._mapPickupPointFromDB(res.point), hasRate: res.hasRate !== false };
  },
  async create(pickupPoint) {
    return this.save(null, pickupPoint);
  },
  async update(id, updates) {
    return this.save(id, updates);
  },
  async delete(id) {
    await deliveryRpc('admin_delete_pickup_point', { p_id: id });
    return true;
  }
};

// ============================================
// SHIPPING RATES API
// ============================================

// ---- delivery admin writes (add-delivery-admin-rpcs.sql)
const mapShippingRate = (rate) => ({
  id: rate.id,
  courier: rate.courier,
  state: rate.state,
  firstKg: rate.first_kg,
  additionalKg: rate.additional_kg,
  paymentType: rate.payment_type || 'prepaid' // Default to prepaid for backward compatibility
});

const DELIVERY_FIELD_UZ = {
  courier: 'kuryer xizmati', courier_service: 'kuryer xizmati', state: 'viloyat', city: 'shahar',
  address: 'manzil', firstKg: "birinchi kg narxi (0 yoki musbat butun son)",
  additionalKg: "qo'shimcha kg narxi (0 yoki musbat butun son)", paymentType: "to'lov turi", active: 'holat', data: "ma'lumotlar"
};

export class DeliveryWriteError extends Error {
  constructor(message, code, extra = {}) {
    super(message);
    this.name = 'DeliveryWriteError';
    this.code = code;
    Object.assign(this, extra);
  }
}

async function deliveryRpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '')) {
      throw new DeliveryWriteError("Ma'lumotlar bazasi yangilanmagan: add-delivery-admin-rpcs.sql migratsiyasini ishga tushiring.", 'migration_required');
    }
    throw new DeliveryWriteError(`Saqlanmadi: server xatosi (${error.code || error.message || "noma'lum"}). Qayta urinib ko'ring.`, 'server', { cause: error });
  }
  const result = data?.result;
  if (result === 'ok') return data;
  if (result === 'forbidden') throw new DeliveryWriteError("Ruxsat yo'q: administrator sifatida qayta kiring.", 'forbidden');
  if (result === 'not_found') throw new DeliveryWriteError("Yozuv topilmadi — u boshqa joyda o'chirilgan bo'lishi mumkin. Sahifani yangilang.", 'not_found');
  if (result === 'duplicate') throw new DeliveryWriteError(`${data.courier} — ${data.state}: bu kuryer va viloyat uchun narx allaqachon bor.`, 'duplicate', { courier: data.courier, state: data.state });
  if (result === 'invalid') {
    const fields = (data.errors || []).map(f => DELIVERY_FIELD_UZ[f] || f);
    throw new DeliveryWriteError(`Noto'g'ri yoki bo'sh: ${fields.join(', ')}.`, 'invalid', { fields: data.errors || [] });
  }
  throw new DeliveryWriteError("Saqlanmadi: serverdan kutilmagan javob.", 'unknown');
}

export const shippingRatesAPI = {
  // Get all shipping rates
  async getAll() {
    const { data, error } = await supabase
      .from('shipping_rates')
      .select('*')
      .order('courier', { ascending: true });

    if (error) throw error;

    return (data || []).map(mapShippingRate);
  },

  // Create (no id) / edit a rate through admin_save_shipping_rate: validated,
  // saved and written to «Audit tarixi» in one transaction
  // (add-delivery-admin-rpcs.sql). The browser has no direct write access.
  async save(id, rate) {
    const data = {};
    for (const k of ['courier', 'state', 'firstKg', 'additionalKg', 'paymentType']) {
      if (rate?.[k] !== undefined) data[k] = rate[k];
    }
    const res = await deliveryRpc('admin_save_shipping_rate', { p_id: id || null, p_data: data });
    return mapShippingRate(res.rate);
  },
  async create(rate) {
    return this.save(null, rate);
  },
  async update(id, updates) {
    return this.save(id, updates);
  },

  // → { pointsWithoutRate }: active pickup points of that courier and region
  async delete(id) {
    const res = await deliveryRpc('admin_delete_shipping_rate', { p_id: id });
    return { pointsWithoutRate: Number(res.pointsWithoutRate) || 0 };
  }
};
