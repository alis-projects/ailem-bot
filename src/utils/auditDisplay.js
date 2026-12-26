// «Audit tarixi»: what a journal entry shows in its row (Foydalanuvchilar
// audit 2026-11-28, item 10). Display only — stored entries are not changed.

export const AUDIT_ENTITY_LABELS = {
  product: 'Mahsulot',
  order: 'Buyurtma',
  category: 'Kategoriya',
  shipping_rate: 'Yetkazib berish narxi',
  pickup_point: 'Olib ketish punkti',
  user: 'Mijoz',
  promotion: 'Aksiya',
  settings: 'Sozlamalar',
  bonus_config: 'Bonus sozlamalari',
  review: 'Sharh',
  walk_in: "Do'kon mijozi"
};

export const formatAuditEntity = (type) => AUDIT_ENTITY_LABELS[type] || type || '';

const ROLE_LABELS = { customer: 'Mijoz', cashier: 'Kassir' };
const roleLabel = (r) => ROLE_LABELS[r || 'customer'] || String(r);

export function parseAuditJson(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object') return v;
  try {
    const p = JSON.parse(v);
    return p && typeof p === 'object' ? p : null;
  } catch {
    return null;
  }
}

const REVIEW_RESULTS = { approved: 'Tasdiqlandi', deleted: "O'chirildi" };

const groupDigits = (n) => String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clean = (s) => (typeof s === 'string' && s.trim() ? s.trim() : null);

// usersById: Map id → user (from the admin's user list), optional
export function auditEntryView(log, usersById) {
  const meta = parseAuditJson(log?.metadata) || {};
  const oldData = parseAuditJson(log?.old_data) || {};
  const newData = parseAuditJson(log?.new_data) || {};
  const id = log?.entity_id != null ? String(log.entity_id) : '';

  let name = clean(meta.name);
  if (log?.entity_type === 'user') {
    name = clean(meta.userName) || name || clean(usersById?.get?.(id)?.name) || null;
  }

  const details = [];
  if (log?.action === 'user.bonus_adjust') {
    const delta = isNum(meta.delta) ? meta.delta
      : (isNum(oldData.bonus_points) && isNum(newData.bonus_points) ? newData.bonus_points - oldData.bonus_points : null);
    if (delta !== null) {
      const change = `${delta > 0 ? '+' : '−'}${groupDigits(delta)} ball`;
      const balance = isNum(oldData.bonus_points) && isNum(newData.bonus_points)
        ? ` (${groupDigits(oldData.bonus_points)} → ${groupDigits(newData.bonus_points)})` : '';
      details.push({ key: 'change', text: change + balance });
    }
    details.push({ key: 'reason', label: 'Sabab', text: clean(meta.reason) || "ko'rsatilmagan" });
  } else if (log?.entity_type === 'review' && (log?.action === 'review.approve' || log?.action === 'review.delete')) {
    const result = REVIEW_RESULTS[clean(meta.result)] || null;
    if (result) details.push({ key: 'result', label: 'Natija', text: result });
    if (clean(meta.productName)) details.push({ key: 'product', label: 'Mahsulot', text: clean(meta.productName) });
    if (isNum(meta.rating)) details.push({ key: 'rating', label: 'Baho', text: String(meta.rating) });
  } else if (log?.action === 'order.stock_return') {
    // fix-refund-stock-report.sql: what actually went back to stock
    const STOCK = { returned: 'hammasi omborga qaytarildi', partly_returned: 'qisman qaytarildi', not_returned: 'omborga qaytarilmadi' };
    const r = clean(meta.result);
    if (r) details.push({ key: 'stock', label: 'Ombor', text: STOCK[r] || r });
    details.push({ key: 'step', label: 'Bosqich', text: meta.step === 'return_received' ? "«Qabul qilindi» (tovar qaytib keldi)" : String(meta.source || '').startsWith('payme') ? "Payme orqali pul qaytarildi" : String(meta.source || '').startsWith('admin_undo') ? 'admin tasdiqni bekor qildi' : "pul qaytarildi" });
    const missed = Array.isArray(meta.stock_missed) ? meta.stock_missed : [];
    if (missed.length) {
      details.push({ key: 'missed', label: 'Qaytarilmagan', text: missed.map(m => {
        const v = [m?.color || m?.selectedColor, m?.size || m?.selectedSize].filter(Boolean).join(' / ');
        const why = m?.reason === 'product not found' ? "mahsulot o'chirilgan" : "variant o'chirilgan";
        return `${[m?.name || 'mahsulot', v].filter(Boolean).join(', ')} × ${m?.quantity ?? '?'} (${why})`;
      }).join('; ') });
    }
  } else if (log?.entity_type === 'shipping_rate') {
    // add-delivery-admin-rpcs.sql: old_data / new_data are the rate rows
    const price = (r) => (isNum(r.first_kg) ? `${groupDigits(r.first_kg)} + ${groupDigits(isNum(r.additional_kg) ? r.additional_kg : 0)}/kg so'm` : null);
    const before = price(oldData);
    const after = price(newData);
    if (before && after && before !== after) details.push({ key: 'price', label: 'Narx', text: `${before} → ${after}` });
    else if (after || before) details.push({ key: 'price', label: 'Narx', text: after || before });
    if (log?.action === 'shipping_rate.delete' && isNum(meta.pointsWithoutRate) && meta.pointsWithoutRate > 0) {
      details.push({ key: 'points', label: 'Narxsiz qolgan faol punktlar', text: String(meta.pointsWithoutRate) });
    }
  } else if (log?.entity_type === 'pickup_point' && meta.hasRate === false) {
    details.push({ key: 'rate', label: 'Narx', text: "bu kuryer va viloyat uchun narx yo'q" });
  } else {
    if (log?.action === 'user.update' && ('role' in oldData || 'role' in newData)) {
      details.push({ key: 'role', label: 'Rol', text: `${roleLabel(oldData.role)} → ${roleLabel(newData.role)}` });
    }
    if (clean(meta.reason)) details.push({ key: 'reason', label: 'Sabab', text: clean(meta.reason) });
  }

  return { name, shortId: id.slice(0, 8), details };
}
