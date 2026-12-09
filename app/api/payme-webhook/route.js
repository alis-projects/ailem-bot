// Payme Merchant API Webhook Handler
// JSON-RPC 2.0 Protocol
// https://developer.help.paycom.uz/protokol-merchant-api

import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';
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

function getTelegramConfig() {
  return {
    botToken: process.env.TELEGRAM_BOT_TOKEN,
    adminChatId: process.env.NEXT_PUBLIC_ADMIN_CHAT_ID,
  };
}

// Send Telegram notification
async function sendTelegramNotification(chatId, message) {
  const { botToken: TELEGRAM_BOT_TOKEN } = getTelegramConfig();
  if (!TELEGRAM_BOT_TOKEN || !chatId) return;

  try {
    const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
    await fetch(url, {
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
      const { data: product } = await getSupabase()
        .from('products')
        .select('*')
        .eq('id', item.productId)
        .single();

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
  const { adminChatId: ADMIN_CHAT_ID } = getTelegramConfig();
  if (!ADMIN_CHAT_ID) return;

  const message = isOutOfStock
    ? `🚨 <b>OUT OF STOCK ALERT</b>\n\nProduct: <b>${escapeTelegramHtml(product.name)}</b>\nCurrent Stock: <b>${stock} units</b>\n\n❌ This product is now unavailable to customers!\n\nPlease restock immediately to continue selling.`
    : `⚠️ <b>Low Stock Alert</b>\n\nProduct: <b>${escapeTelegramHtml(product.name)}</b>\nCurrent Stock: <b>${stock} units</b>\nStatus: Running low\n\nPlease consider restocking soon to avoid stockouts.`;

  await sendTelegramNotification(ADMIN_CHAT_ID, message);
}

function getCourierName(order) {
  if (!order.courier) return 'Yetkazib berish';
  if (typeof order.courier === 'string') {
    try {
      return JSON.parse(order.courier).name || order.courier;
    } catch {
      return order.courier;
    }
  }
  return order.courier?.name || 'Yetkazib berish';
}

export async function POST(request) {
  // Rate limit: 30 requests per minute
  const { success: withinLimit } = rateLimit(request, { maxRequests: 30, windowMs: 60_000 });
  if (!withinLimit) {
    return NextResponse.json({
      jsonrpc: '2.0', id: null,
      error: { code: -32600, message: 'Too many requests' },
    }, { status: 429 });
  }

  // Next resolves this public flag at build time, like the Payme checkout URL.
  // Only an explicit test build may accept the test credential.
  const isTestMode = process.env.NEXT_PUBLIC_PAYME_TEST_MODE === 'true';
  const testKey = process.env.PAYME_TEST_KEY;
  const additionalKeys = (process.env.PAYME_ADDITIONAL_KEYS || '').split(',').map((key) => key.trim());
  const candidateKeys = [process.env.PAYME_KEY, ...additionalKeys, testKey]
    .filter((key) => key && (isTestMode || key !== testKey));

  const merchantId = process.env.NEXT_PUBLIC_PAYME_MERCHANT_ID;
  const validAuthHeaders = [];

  candidateKeys.forEach((key) => {
    validAuthHeaders.push(`Basic ${Buffer.from(`Paycom:${key}`).toString('base64')}`);
    if (merchantId) {
      validAuthHeaders.push(`Basic ${Buffer.from(`${merchantId}:${key}`).toString('base64')}`);
    }
  });

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({
      jsonrpc: '2.0', id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON' },
    });
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json({
      jsonrpc: '2.0', id: null,
      error: { code: -32600, message: 'Invalid request: body must be an object' },
    });
  }

  if (!validAuthHeaders.length) {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: body?.id || null,
      error: { code: -32400, message: 'Payme configuration missing' },
    });
  }

  const authHeader = request.headers.get('authorization')?.trim();

  if (!authHeader || !validAuthHeaders.some((expected) => timingSafeEqualText(expected, authHeader))) {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: body?.id || null,
      error: { code: -32504, message: 'Insufficient privileges to perform the operation' },
    });
  }

  const { method, params, id: requestId } = body;

  // Validate method and params
  if (!method || typeof method !== 'string') {
    return NextResponse.json({
      jsonrpc: '2.0', id: requestId || null,
      error: { code: -32600, message: 'Invalid request: missing method' },
    });
  }

  if (params !== undefined && (typeof params !== 'object' || params === null)) {
    return NextResponse.json({
      jsonrpc: '2.0', id: requestId || null,
      error: { code: -32600, message: 'Invalid request: params must be an object' },
    });
  }

  try {
    switch (method) {
      case 'CheckPerformTransaction':
        return await checkPerformTransaction(params, requestId);
      case 'CreateTransaction':
        return await createTransaction(params, requestId);
      case 'PerformTransaction':
        return await performTransaction(params, requestId);
      case 'CancelTransaction':
        return await cancelTransaction(params, requestId);
      case 'CheckTransaction':
        return await checkTransaction(params, requestId);
      default:
        return NextResponse.json({
          jsonrpc: '2.0',
          id: requestId,
          error: { code: -32601, message: 'Method not found' },
        });
    }
  } catch (error) {
    console.error('Payme webhook error:', error);
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -32400, message: 'Internal error' },
    });
  }
}

async function checkPerformTransaction(params, requestId) {
  const { account, amount } = params;
  const paymeOrderId = String(account.order_id);

  const { data: order, error: orderError } = await getSupabase()
    .from('orders')
    .select('*')
    .eq('payme_order_id', paymeOrderId)
    .single();

  if (orderError || !order) {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31050, message: `Order not found for Payme ID: ${paymeOrderId}` },
    });
  }

  const expectedAmount = Math.round(Number(order.total) * 100);
  if (Number(amount) !== expectedAmount) {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31001, message: `Incorrect amount. Expected ${expectedAmount} tiyin, got ${amount} tiyin` },
    });
  }

  // Advisory only — CreateTransaction re-checks this under the order lock
  if (order.status !== 'pending' || order.fulfilled_at
      || (order.payme_transaction_id && Number(order.payme_state) >= 1)) {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31051, message: 'Order already paid or being paid' },
    });
  }

  // Stock (advisory too): CreateTransaction reserves it under row locks
  const { data: shortages, error: stockError } = await getSupabase()
    .rpc('order_stock_shortages', { p_payme_order_id: paymeOrderId });
  if (stockError) {
    console.error('order_stock_shortages failed:', stockError);
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31008, message: 'Stock check failed' },
    });
  }
  if (Array.isArray(shortages) && shortages.length > 0) return outOfStock(requestId);

  return NextResponse.json({ jsonrpc: '2.0', id: requestId, result: { allow: true } });
}

async function createTransaction(params, requestId) {
  const { id, time, account, amount } = params;
  const paymeOrderId = String(account.order_id);

  // Binding, amount and eligibility are decided atomically in the database
  // (supabase-migrations/add-payment-fulfillment.sql): a different transaction
  // can never replace one that is active or performed.
  const { data, error } = await getSupabase().rpc('payme_create_transaction', {
    p_payme_order_id: paymeOrderId,
    p_transaction_id: typeof id === 'string' ? id : null,
    p_time: Number.isSafeInteger(time) ? time : Date.now(),
    p_amount: Number.isFinite(Number(amount)) ? Number(amount) : null,
  });

  if (error || !data) {
    console.error('payme_create_transaction failed:', error);
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31008, message: 'Failed to create transaction' },
    });
  }

  switch (data.result) {
    case 'created':
    case 'existing':
      return NextResponse.json({
        jsonrpc: '2.0',
        id: requestId,
        result: { create_time: data.create_time, transaction: id, state: data.state },
      });
    case 'order_not_found':
      return NextResponse.json({
        jsonrpc: '2.0',
        id: requestId,
        error: { code: -31050, message: 'Order not found' },
      });
    case 'wrong_amount':
      return NextResponse.json({
        jsonrpc: '2.0',
        id: requestId,
        error: { code: -31001, message: `Incorrect amount. Expected ${data.expected} tiyin, got ${amount} tiyin` },
      });
    case 'out_of_stock':
      return outOfStock(requestId);
    default:
      return NextResponse.json({
        jsonrpc: '2.0',
        id: requestId,
        error: { code: -31051, message: 'Order already paid or being paid' },
      });
  }
}

// Not enough stock for the order: Payme shows the message and does not
// charge (account errors are -31050..-31099).
function outOfStock(requestId) {
  return NextResponse.json({
    jsonrpc: '2.0',
    id: requestId,
    error: {
      code: -31052,
      message: {
        uz: 'Buyurtmadagi mahsulot omborda qolmadi',
        ru: 'Товара из заказа нет в наличии',
        en: 'Ordered item is out of stock',
      },
      data: 'order_id',
    },
  });
}

async function performTransaction(params, requestId) {
  const { id } = params;

  // Marking the order paid, stock and bonuses happen in ONE database
  // transaction, at most once per order. A failure changes nothing (Payme's
  // retry repeats it); a retry after a lost response gets the stored result.
  const { data, error } = await getSupabase().rpc('payme_perform_transaction', {
    p_transaction_id: typeof id === 'string' ? id : null,
    p_time: Date.now(),
  });

  if (error || !data) {
    console.error('payme_perform_transaction failed:', error);
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31008, message: 'Failed to perform transaction' },
    });
  }

  if (data.result === 'transaction_not_found') {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31003, message: 'Transaction not found' },
    });
  }

  if (data.result === 'already_performed') {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      result: { transaction: id, perform_time: data.perform_time, state: 2 },
    });
  }

  if (data.result !== 'performed') {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31008, message: 'Unable to perform operation' },
    });
  }

  // Committed. Notifications are separate from fulfillment: a failure here
  // never repeats or undoes the database effects.
  const order = data.order;
  const startTime = Date.now();
  const courierName = getCourierName(order);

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
      const { adminChatId: ADMIN_CHAT_ID } = getTelegramConfig();
      if (ADMIN_CHAT_ID) {
        const itemsList =
          order.items && order.items.length > 0
            ? order.items
                .map((item) => {
                  const itemName = item.productName || item.name || 'Mahsulot';
                  const itemPrice = (item.price || 0).toLocaleString();
                  return `  • ${escapeTelegramHtml(itemName)} (x${item.quantity}) - ${itemPrice} UZS`;
                })
                .join('\n')
            : '  • Mahsulotlar mavjud emas';
        const adminMessage = `🔔 <b>Yangi buyurtma to'lovi!</b>\n\nBuyurtma: <b>#${escapeTelegramHtml(order.order_number || order.id)}</b>\nMijoz: ${escapeTelegramHtml(order.user_name || "Noma'lum")}\nTelefon: ${escapeTelegramHtml(order.user_phone || "Noma'lum")}\n\n📦 <b>Mahsulotlar:</b>\n${itemsList}\n\n💰 <b>Jami:</b> ${order.total.toLocaleString()} UZS\n🚚 <b>Yetkazib berish:</b> ${escapeTelegramHtml(courierName)}\n📍 <b>Manzil:</b> ${escapeTelegramHtml(order.delivery_info?.city || order.delivery_info?.address || "Noma'lum")}\n\n✅ To'lov tasdiqlandi. Buyurtmani yetkazib bering.`;
        await sendTelegramNotification(ADMIN_CHAT_ID, adminMessage);
      }
    })().catch((e) => console.error('Admin notification failed:', e)),
  ]).catch((e) => console.error('Background tasks failed:', e));

  const elapsed = Date.now() - startTime;
  if (elapsed < 2000) {
    await new Promise((resolve) => setTimeout(resolve, 2000 - elapsed));
  }

  return NextResponse.json({
    jsonrpc: '2.0',
    id: requestId,
    result: { transaction: id, perform_time: data.perform_time, state: 2 },
  });
}

// Cancel is decided atomically in the database (payme_cancel_transaction,
// supabase-migrations/add-admin-approve-order.sql + add-payme-refund.sql):
//   * unperformed (state 1): the order is rejected, unless it was already
//     processed another way; state -1
//   * performed (state 2) = a refund: stock (if not shipped yet) and bonuses
//     are returned once, status 'refunded' / 'return_pending'; state -2
// Repeated cancels return the stored state and time, nothing changes.
async function cancelTransaction(params, requestId) {
  const { id, reason } = params;
  const cancelTime = Date.now();

  const { data, error } = await getSupabase().rpc('payme_cancel_transaction', {
    p_transaction_id: id == null ? null : String(id),
    p_time: cancelTime,
    p_reason: Number.isInteger(Number(reason)) ? Number(reason) : null,
  });
  if (error) {
    console.error('Payme CancelTransaction failed:', error);
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31008, message: 'Unable to cancel transaction' },
    });
  }

  // A refund of a paid order: tell the admin (goods to take back, bonuses)
  if (data?.result === 'cancelled' && Number(data.state) === -2) {
    notifyAdminRefund(id, data).catch((e) => console.error('Refund notification failed:', e));
  }

  // Unknown transaction: answered as before (no order changed)
  const state = data?.state ?? -1;
  const time = data?.cancel_time ?? cancelTime;
  return NextResponse.json({
    jsonrpc: '2.0',
    id: requestId,
    result: { transaction: id, cancel_time: Number(time), state: Number(state) },
  });
}

async function checkTransaction(params, requestId) {
  const { id } = params;

  const { data: order } = await getSupabase()
    .from('orders')
    .select('*')
    .eq('payme_transaction_id', id)
    .single();

  if (!order) {
    return NextResponse.json({
      jsonrpc: '2.0',
      id: requestId,
      error: { code: -31003, message: 'Transaction not found' },
    });
  }

  return NextResponse.json({
    jsonrpc: '2.0',
    id: requestId,
    result: {
      create_time: order.payme_create_time || 0,
      perform_time: order.payme_perform_time || 0,
      cancel_time: order.payme_cancel_time || 0,
      transaction: id,
      state: order.payme_state || 1,
      reason: order.payme_cancel_reason || null,
    },
  });
}

async function notifyAdminRefund(transactionId, data) {
  const { adminChatId: ADMIN_CHAT_ID } = getTelegramConfig();
  if (!ADMIN_CHAT_ID) return;
  const { data: order } = await getSupabase()
    .from('orders')
    .select('order_number, total, status, refund')
    .eq('payme_transaction_id', String(transactionId))
    .maybeSingle();
  if (!order) return;
  const r = order.refund || {};
  const lines = [
    `↩️ <b>Payme orqali pul qaytarildi</b>`,
    `Buyurtma: <b>#${escapeTelegramHtml(order.order_number)}</b>, ${Number(order.total).toLocaleString()} UZS`,
    order.status === 'return_pending'
      ? `📦 Mahsulot jo'natilgan: qaytib kelganda admin panelda «Qabul qilindi» ni bosing (ombor shundan keyin to'ldiriladi).`
      : r.stock === 'returned'
      ? `📦 Mahsulot omborga qaytarildi.`
      : r.stock === 'partly_returned'
      ? `📦 Mahsulot omborga qisman qaytarildi: ba'zi variantlar yoki mahsulotlar endi yo'q — qoldiqni qo'lda tekshiring.`
      : r.stock === 'not_returned'
      ? `📦 Mahsulot omborga qaytarilmadi: variant yoki mahsulot endi yo'q — qoldiqni qo'lda tekshiring.`
      : `📦 Ombor o'zgartirilmadi.`,
    `🎁 Bonus: ${r.bonus_returned || 0} qaytarildi, ${r.bonus_revoked || 0} bekor qilindi${r.bonus_shortfall ? `, ${r.bonus_shortfall} allaqachon sarflangan — bonus qarzi yozildi` : ''}${r.bonus_debt_restored ? `, ${r.bonus_debt_restored} eski qarzga qaytarildi` : ''}.`
  ];
  if (r.needs_reconciliation) {
    const why = (Array.isArray(r.reconcile) ? r.reconcile : []).some(x => String(x).startsWith('bonus'))
      ? `bonus miqdori tarixda tasdiqlanmagan, balans o'zgartirilmadi`
      : `admin paneldagi buyurtma kartasini tekshiring`;
    lines.push(`⚠️ <b>Sverka talab qilinadi</b>: ${why}.`);
  }
  await sendTelegramNotification(ADMIN_CHAT_ID, lines.join('\n'));
}
