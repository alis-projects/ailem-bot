// Request headers of a page that shows the customer its session belongs to
export function pageOf(cookie) {
  if (!cookie) return {};
  let shown;
  try { shown = JSON.parse(Buffer.from(cookie.split('=')[1].split('.')[0], 'base64url')).uid; } catch { /* not a session */ }
  return { cookie, ...(shown && { 'x-ailem-customer': shown }) };
}
