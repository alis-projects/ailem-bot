// «Foydalanuvchilar» counters (Foydalanuvchilar audit
// 2026-11-28, item 13). Counted from the orders actually linked to a
// customer (orders.user_id), not from users.total_orders (fulfilled orders
// only, and not kept in sync for older orders).

const orderUserId = (o) => String(o?.userId ?? o?.user_id ?? '');

// userId → { count, phones: Set }
export function ordersByUser(orders) {
  const map = new Map();
  for (const o of Array.isArray(orders) ? orders : []) {
    const uid = orderUserId(o);
    if (!uid) continue;
    if (!map.has(uid)) map.set(uid, { count: 0, phones: new Set() });
    const e = map.get(uid);
    e.count += 1;
    const d = o?.deliveryInfo || o?.delivery_info || {};
    [o?.userPhone, o?.user_phone, d.phone, d.phoneNumber].filter(Boolean).forEach(p => e.phones.add(String(p)));
  }
  return map;
}

// «Buyurtmali»: customers in the list with at least one linked order
export function customersWithOrders(users, byUser) {
  return (Array.isArray(users) ? users : []).filter(u => (byUser.get(String(u.id))?.count || 0) > 0).length;
}

// «Bugun faol»: nothing records customer activity (logins / visits are not
// stored), so there is no confirmed number to show.
export const ACTIVE_TODAY_UNKNOWN = "ma'lumot yo'q";
