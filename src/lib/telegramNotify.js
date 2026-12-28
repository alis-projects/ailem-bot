// Use this on data interpolated into HTML text, leaving the template tags intact.
export function escapeTelegramHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// The recipient can have a different phone from the Telegram account holder.
export function paymentContactPhone(order) {
  return String(order.delivery_info?.phone ?? '').trim()
    || String(order.user_phone ?? '').trim()
    || "Noma'lum";
}
