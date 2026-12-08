// Click.uz Webhook Handler
// Handles prepare and complete requests from Click proxy

import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';
import { canonicalClickTransId } from '../../../src/lib/paymentIds';
import crypto from 'crypto';
import { rateLimit } from '../../../src/lib/rate-limit';
import { timingSafeEqualText } from '../../../src/lib/timingSafeEqualText';
import { escapeTelegramHtml } from '../../../src/lib/telegramNotify';

// Server-only service-role client: this trusted webhook updates orders,
// stock and bonuses, which API roles may not write once RLS is enforced
// (supabase-migrations/secure-products.sql). Lazy-init avoids build-time
// errors when env vars aren't available.
let _supabase;
function getSupabase() {
  if (!_supabase) {
    _supabase = createServerSupabaseClient();
  }
  return _supabase;
}

function getClickServiceId() {
  return process.env.CLICK_SERVICE_ID;
}

function getClickSecretKey() {
  return process.env.CLICK_SECRET_KEY;
}

function getTelegramConfig() {
  return {
    botToken: process.env.TELEGRAM_BOT_TOKEN,
    adminChatId: process.env.NEXT_PUBLIC_ADMIN_CHAT_ID,
  };
}

// Verify Click.uz signature (MD5 hash)
function verifyClickSignature(params) {
  const secretKey = getClickSecretKey();
  if (!secretKey) return false;

  const { click_trans_id, service_id, merchant_trans_id, merchant_prepare_id, amount, action, sign_time, sign_string } = params;

  // Click sends action=0 for prepare, action=1 for complete
  let expectedString;
  if (action === 0 || !merchant_prepare_id) {
    // Prepare: click_trans_id + service_id + secret_key + merchant_trans_id + amount + action + sign_time
    expectedString = `${click_trans_id}${service_id}${secretKey}${merchant_trans_id}${amount}${action}${sign_time}`;
  } else {
    // Complete: click_trans_id + service_id + secret_key + merchant_trans_id + merchant_prepare_id + amount + action + sign_time
    expectedString = `${click_trans_id}${service_id}${secretKey}${merchant_trans_id}${merchant_prepare_id}${amount}${action}${sign_time}`;
  }

  const expectedSign = crypto.createHash('md5').update(expectedString).digest('hex');
  return timingSafeEqualText(expectedSign, sign_string);
}

async function sendTelegramNotification(chatId, message) {
  const { botToken } = getTelegramConfig();
  if (!botToken || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: 'HTML' }),
    });
  } catch (error) {
    console.error('Telegram notification error:', error);
  }
}

async function checkLowStockAndAlert(order) {
  try {
    const { data: settings } = await getSupabase()
      .from('app_settings')
      .select('inventory')
      .eq('id', 1)
      .single();

    const threshold = settings?.inventory?.low_stock_threshold || 10;

    for (const item of order.items) {
      const productId = item.id || item.productId || item.product_id;
      if (!productId) continue;

      const { data: product } = await getSupabase().from('products').select('*').eq('id', productId).single();
      if (!product) continue;

      const hasVariants = product.variants && product.variants.length > 0;
      const currentStock = hasVariants
        ? product.variants.reduce((sum, v) => sum + (v.stock || 0), 0)
        : product.stock || 0;

      if (currentStock === 0) {
        await sendLowStockAlert(product, currentStock, true);
      } else if (currentStock <= threshold) {
        await sendLowStockAlert(product, currentStock, false);
      }
    }
  } catch (error) {
    console.error('Failed to check low stock:', error);
  }
}

async function sendLowStockAlert(product, stock, isOutOfStock) {
  const { adminChatId } = getTelegramConfig();
  if (!adminChatId) return;
  const message = isOutOfStock
    ? `🚨 <b>OUT OF STOCK ALERT</b>\n\nProduct: <b>${escapeTelegramHtml(product.name)}</b>\nCurrent Stock: <b>${stock} units</b>\n\n❌ This product is now unavailable to customers!`
    : `⚠️ <b>Low Stock Alert</b>\n\nProduct: <b>${escapeTelegramHtml(product.name)}</b>\nCurrent Stock: <b>${stock} units</b>\nStatus: Running low`;
  await sendTelegramNotification(adminChatId, message);
}

function getCourierName(order) {
  if (!order.courier) return 'Yetkazib berish';
  if (typeof order.courier === 'string') {
    try { return JSON.parse(order.courier).name || order.courier; } catch { return order.courier; }
  }
  return order.courier?.name || 'Yetkazib berish';
}

export async function POST(request) {
  // Rate limit: 20 requests per minute
  const { success: withinLimit } = rateLimit(request, { maxRequests: 20, windowMs: 60_000 });
  if (!withinLimit) {
    return NextResponse.json({ error: -9, error_note: 'Too many requests' }, { status: 429 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: -8, error_note: 'Invalid JSON body' });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: -8, error_note: 'Invalid JSON body' });
  }

  const { method } = body;

  // Validate required fields
  if (!method || !['prepare', 'complete'].includes(method)) {
    return NextResponse.json({ error: -3, error_note: 'Invalid or missing method' });
  }

  // Verify Click signature
  if (!verifyClickSignature(body)) {
    return NextResponse.json({ error: -1, error_note: 'Invalid signature' });
  }

  try {
    switch (method) {
      case 'prepare':
        return await handlePrepare(body);
      case 'complete':
        return await handleComplete(body);
      default:
        return NextResponse.json({ error: -3, error_note: 'Action not found' });
    }
  } catch (error) {
    console.error('Click webhook error:', error);
    return NextResponse.json({ error: -9, error_note: 'Internal error' });
  }
}

async function handlePrepare(params) {
  const { click_trans_id, service_id, merchant_trans_id, amount } = params;

  // Validate required fields
  if (!click_trans_id || !service_id || !merchant_trans_id || amount === undefined) {
    return NextResponse.json({
      click_trans_id, merchant_trans_id, merchant_prepare_id: 0,
      error: -8, error_note: 'Missing required parameters',
    });
  }

  if (service_id.toString() !== getClickServiceId()) {
    return NextResponse.json({
      click_trans_id, merchant_trans_id, merchant_prepare_id: 0,
      error: -5, error_note: 'Service ID is invalid',
    });
  }

  const { data: order, error: orderError } = await getSupabase()
    .from('orders')
    .select('*')
    .eq('click_order_id', merchant_trans_id)
    .single();

  if (orderError || !order) {
    return NextResponse.json({
      click_trans_id, merchant_trans_id, merchant_prepare_id: 0,
      error: -5, error_note: `Order not found: ${merchant_trans_id}`,
    });
  }

  const expectedAmount = Math.round(Number(order.total));
  if (Number(amount) !== expectedAmount) {
    return NextResponse.json({
      click_trans_id, merchant_trans_id, merchant_prepare_id: 0,
      error: -2, error_note: `Incorrect amount. Expected ${expectedAmount} UZS, got ${amount} UZS`,
    });
  }

  if (order.status === 'approved' && order.click_trans_id) {
    return NextResponse.json({
      click_trans_id, merchant_trans_id, merchant_prepare_id: 0,
      error: -4, error_note: 'Order already paid',
    });
  }

  return NextResponse.json({
    click_trans_id, merchant_trans_id, merchant_prepare_id: Date.now(),
    error: 0, error_note: 'Success',
  });
}

async function handleComplete(params) {
  const { click_trans_id, service_id, click_paydoc_id, merchant_trans_id, merchant_prepare_id, error: click_error } = params;
  // Same id whether Click sends it as a number or a string (orders.click_trans_id is TEXT)
  const transId = canonicalClickTransId(click_trans_id);

  // Validate required fields
  if (!transId || !service_id || !merchant_trans_id) {
    return NextResponse.json({
      click_trans_id, merchant_trans_id, merchant_confirm_id: 0,
      error: -8, error_note: 'Missing required parameters',
    });
  }

  if (service_id.toString() !== getClickServiceId()) {
    return NextResponse.json({
      click_trans_id, merchant_trans_id, merchant_confirm_id: 0,
      error: -5, error_note: 'Service ID is invalid',
    });
  }

  const merchant_confirm_id = Date.now();
  const isApproved = click_error === undefined || click_error === null || Number(click_error) >= 0;
  const clickError = isApproved ? null : (Number.isSafeInteger(Number(click_error)) ? Number(click_error) : -1);

  // Status change, stock and bonuses happen in ONE database transaction
  // under the order lock (supabase-migrations/add-payment-fulfillment.sql),
  // at most once per order. A failure changes nothing, so Click's retry
  // repeats it; a retry after a lost response gets "already processed".
  const { data, error: completeError } = await getSupabase().rpc('click_complete_payment', {
    p_click_order_id: String(merchant_trans_id),
    p_trans_id: transId,
    p_error: clickError,
    p_time: Date.now(),
  });

  if (completeError || !data) {
    console.error('click_complete_payment failed:', completeError);
    return NextResponse.json({
      click_trans_id, merchant_trans_id, merchant_confirm_id: 0,
      error: -7, error_note: 'Failed to update order',
    });
  }

  switch (data.result) {
    case 'completed':
    case 'rejected':
      break;
    case 'already_processed':
      return NextResponse.json({
        click_trans_id, merchant_trans_id, merchant_confirm_id,
        merchant_prepare_id: merchant_prepare_id || 0,
        click_paydoc_id,
        error: 0, error_note: 'Already processed',
      });
    case 'order_not_found':
      return NextResponse.json({
        click_trans_id, merchant_trans_id, merchant_confirm_id: Date.now(),
        error: -5, error_note: 'Order not found',
      });
    case 'already_paid':
      return NextResponse.json({
        click_trans_id, merchant_trans_id, merchant_confirm_id: 0,
        error: -4, error_note: 'Already paid',
      });
    case 'cancelled':
      return NextResponse.json({
        click_trans_id, merchant_trans_id, merchant_confirm_id: 0,
        error: -9, error_note: 'Transaction cancelled',
      });
    default:
      return NextResponse.json({
        click_trans_id, merchant_trans_id, merchant_confirm_id: 0,
        error: -7, error_note: 'Failed to update order',
      });
  }

  if (data.result === 'completed') {
    // Committed. Notifications are separate from fulfillment: a failure here
    // never repeats or undoes the database effects.
    const order = data.order;
    const startTime = Date.now();
    const courierName = getCourierName(order);
    const { adminChatId } = getTelegramConfig();

    await Promise.all([
      checkLowStockAndAlert(order).catch((e) => console.error('Low stock check failed:', e)),
      (async () => {
        const userChatId = order.user_telegram_id;
        if (userChatId && !String(userChatId).startsWith('demo-')) {
          const msg = `🎉 <b>To'lov muvaffaqiyatli!</b>\n\nSizning buyurtmangiz <b>#${escapeTelegramHtml(order.order_number || order.id)}</b> tasdiqlandi!\n\n📦 Mahsulotlar: ${order.items?.length || 0} ta\n💰 Jami: ${order.total.toLocaleString()} UZS\n🚚 Yetkazib berish: ${escapeTelegramHtml(courierName)}\n\nBuyurtmangiz tez orada yetkazib beriladi. Xarid uchun rahmat! 🛍️`;
          await sendTelegramNotification(userChatId, msg);
        }
      })().catch((e) => console.error('Customer notification failed:', e)),
      (async () => {
        if (adminChatId) {
          const itemsList = order.items && order.items.length > 0
            ? order.items.map((item) => `  • ${escapeTelegramHtml(item.productName || item.name || 'Mahsulot')} (x${item.quantity}) - ${(item.price || 0).toLocaleString()} UZS`).join('\n')
            : '  • Mahsulotlar mavjud emas';
          const adminMessage = `🔔 <b>Yangi buyurtma to'lovi!</b>\n\nBuyurtma: <b>#${escapeTelegramHtml(order.order_number || order.id)}</b>\nMijoz: ${escapeTelegramHtml(order.user_name || "Noma'lum")}\nTelefon: ${escapeTelegramHtml(order.user_phone || "Noma'lum")}\n\n📦 <b>Mahsulotlar:</b>\n${itemsList}\n\n💰 <b>Jami:</b> ${order.total.toLocaleString()} UZS\n🚚 <b>Yetkazib berish:</b> ${escapeTelegramHtml(courierName)}\n📍 <b>Manzil:</b> ${escapeTelegramHtml(order.delivery_info?.city || order.delivery_info?.address || "Noma'lum")}\n\n✅ To'lov tasdiqlandi. Buyurtmani yetkazib bering.`;
          await sendTelegramNotification(adminChatId, adminMessage);
        }
      })().catch((e) => console.error('Admin notification failed:', e)),
    ]).catch((e) => console.error('Background tasks failed:', e));

    const elapsed = Date.now() - startTime;
    if (elapsed < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 2000 - elapsed));
    }
  }

  return NextResponse.json({
    click_trans_id, merchant_trans_id, merchant_confirm_id,
    merchant_prepare_id: merchant_prepare_id || 0,
    click_paydoc_id,
    error: 0, error_note: 'Success',
  });
}
