import { escapeTelegramHtml } from '../../../src/lib/telegramNotify';

export async function sendInventoryAlerts(supabase) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.NEXT_PUBLIC_ADMIN_CHAT_ID;
  if (!token || !chatId) return;

  try {
    const { data, error } = await supabase.rpc('claim_inventory_alerts');
    if (error) throw error;
    await Promise.all((data || []).map(async alert => {
      const title = alert.kind === 'out' ? '🚨 Mahsulot tugadi' : '⚠️ Kam zaxira';
      const product = [alert.product_name, alert.variant_label].filter(Boolean).join(' — ');
      const message = `${title}\n<b>${escapeTelegramHtml(product)}</b>\nQoldiq: ${alert.stock} dona`;
      try {
        const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(3000),
          body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: 'HTML' })
        });
        if (!response.ok) console.error('Inventory alert was rejected', { id: alert.id, status: response.status });
      } catch {
        // A transport error can mean Telegram received it but the response was lost.
        console.error('Inventory alert delivery could not be confirmed', { id: alert.id });
      }
    }));
  } catch (error) {
    console.error('Could not claim inventory alerts:', error);
  }
}
