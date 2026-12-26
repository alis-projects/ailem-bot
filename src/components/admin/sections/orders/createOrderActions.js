import { getStatusLabel } from '../../../../utils/helpers';
import { rejectRefusalMessage, undoNeedsBonusCheck } from '../../../../utils/orderCard';
import { isPaymeOpen } from './orderStatusDisplay';
import { notifyReferrerReward } from '../../../../services/telegram';

export const APPROVE_REASON_LABEL = "Sabab (masalan: naqd to'landi, kartaga o'tkazildi)";
const PAYMENT_OPEN = "Mijoz Payme orqali to'lovni boshlagan, u hali tugamagan. To'lov o'tsa, buyurtma o'zi tasdiqlanadi. Buyurtma kerak bo'lmasa — «Rad etish» ni bosing.";

export function createOrderActions({ orders, approveOrder, undoApproval, rejectOrder, updateOrderStatus, confirmReturn, confirm, toast }) {
  // Readable reason when the database refused an approval (nothing changed)
  const approveErrorMessage = (error) => {
    if (error?.code === 'insufficient_stock') {
      const list = (error.items || []).map(i =>
        `${i.name || i.productId}${i.color ? ` (${i.color}${i.size ? ` / ${i.size}` : ''})` : ''}: ${i.available ?? 0} / ${i.requested ?? '?'}`
      ).join('; ');
      return `Omborda yetarli mahsulot yo'q, buyurtma o'zgartirilmadi. ${list}`;
    }
    if (error?.code === 'payment_open') return PAYMENT_OPEN;
    if (error?.code === 'reason_required') return 'Sababini yozing (kamida 3 belgi)';
    if (error?.code === 'already_fulfilled' || error?.code === 'not_pending') {
      return `Buyurtma allaqachon qayta ishlangan (${error.status ? getStatusLabel(error.status) : 'holat o\'zgargan'}). Ro'yxatni yangilang.`;
    }
    return 'Buyurtmani tasdiqlashda xatolik. Qayta urinib ko\'ring.';
  };

  // Refused «Rad etish»: say why and what to do (Payme Business cabinet for a
  // Payme payment, not available yet for cash / manual, refund status if one
  // already started) — based on the order as it is now
  const rejectErrorMessage = (error, order) => rejectRefusalMessage(error, error?.order || order);

  // Telegram message to the referrer whose commission the approval credited.
  // Never throws (the approval itself is already done).
  const notifyReferrer = async (referrer) => {
    if (!referrer?.telegram_id || !(referrer.commission > 0)) return;
    try {
      await notifyReferrerReward(referrer, referrer.commission, referrer.referrals || 0);
    } catch (notifyError) {
      console.error('Failed to notify referrer:', notifyError);
    }
  };

  const handleApprove = async (orderId) => {
    const order = orders.find(o => o.id === orderId);
    if (!order) return;
    if (isPaymeOpen(order)) {
      toast.error(PAYMENT_OPEN);
      return;
    }

    const reason = await confirm({
      title: 'Buyurtmani tasdiqlash',
      message: "Bu buyurtma uchun onlayn to'lov tasdiqlanmagan. Pulni boshqa yo'l bilan olgan bo'lsangizgina tasdiqlang. Ombordagi mahsulotlar kamaytiriladi va bonus ballar beriladi.",
      reasonLabel: APPROVE_REASON_LABEL,
      type: 'warning',
      confirmText: 'Tasdiqlash',
      cancelText: 'Bekor qilish'
    });

    if (reason) {
      try {
        // Stock, bonuses and status are applied by the database in one
        // transaction (admin_approve_order); the customer is notified there too.
        const { referrer } = await approveOrder(orderId, reason);
        toast.success('Buyurtma muvaffaqiyatli tasdiqlandi');
        await notifyReferrer(referrer);
      } catch (error) {
        console.error('❌ Failed to approve order:', error);
        toast.error(approveErrorMessage(error));
      }
    }
  };

  // A manual approval made by mistake: only before shipping, once
  const handleUndoApproval = async (orderId) => {
    const order = orders.find(o => o.id === orderId);
    if (!order) return;
    const reason = await confirm({
      title: 'Tasdiqni bekor qilish',
      message: "Buyurtma rad etiladi: mahsulotlar omborga qaytariladi. " + (undoNeedsBonusCheck(order)
        ? "Bu eski buyurtma: bonuslarning aniq miqdori yozilmagan, to'liq qaytarilmaydi — ularni qo'lda tekshirish kerak. "
        : "Buyurtmada ishlatilgan bonuslar mijozga qaytariladi, berilgan bonuslar olib qo'yiladi. ") + "Mijozdan olingan pulni o'zingiz qaytarasiz. Bu amalni ortga qaytarib bo'lmaydi.",
      reasonLabel: 'Sabab',
      type: 'danger',
      confirmText: 'Tasdiqni bekor qilish',
      cancelText: 'Yopish'
    });
    if (!reason) return;
    try {
      const result = await undoApproval(orderId, reason);
      if (result?.refund?.needs_reconciliation) {
        toast.warning("Tasdiq bekor qilindi, lekin hammasi avtomatik qaytarilmadi. Sverka talab qilinadi: buyurtma kartasini oching.");
      } else {
        toast.success("Tasdiq bekor qilindi, buyurtma rad etildi");
      }
    } catch (error) {
      console.error('❌ Failed to undo approval:', error);
      toast.error(
        error?.code === 'not_manual' ? "To'lov Payme yoki Click orqali tasdiqlangan — pulni ularning kabineti orqali qaytaring."
          : error?.code === 'not_approved' ? `Buyurtma holati: ${getStatusLabel(error.status)}. Tasdiqni bekor qilib bo'lmaydi.`
          : error?.code === 'reason_required' ? 'Sababini yozing (kamida 3 belgi)'
          : "Tasdiqni bekor qilishda xatolik. Qayta urinib ko'ring."
      );
    }
  };

  const handleReject = async (orderId) => {
    const order = orders.find(o => o.id === orderId);
    if (!order) return;

    const confirmed = await confirm({
      title: 'Buyurtmani rad etish',
      message: 'Buyurtmani rad etmoqchimisiz? Faqat hali qayta ishlanmagan (to\'lanmagan va tasdiqlanmagan) buyurtmani rad etish mumkin.',
      type: 'danger',
      confirmText: 'Rad etish',
      cancelText: 'Bekor qilish'
    });

    if (confirmed) {
      try {
        // Decided in the database (admin_reject_order); the customer is
        // notified by rejectOrder. Processed orders are refused, see below.
        await rejectOrder(orderId);
        toast.success('Buyurtma rad etildi');
      } catch (error) {
        console.error('❌ Failed to reject order:', error);
        toast.error(rejectErrorMessage(error, order));
      }
    }
  };

  // Why the database refused a status change (nothing changed)
  const statusErrorMessage = (error) => {
    if (error?.code === 'not_allowed') return `Buyurtma holati: ${getStatusLabel(error.status)}. Bu holatdan o'zgartirib bo'lmaydi.`;
    if (error?.code === 'status_changed') return `Buyurtma holati o'zgargan: ${getStatusLabel(error.status)}. Ro'yxat yangilandi.`;
    if (error?.code === 'not_found') return 'Buyurtma topilmadi';
    if (error?.code === 'forbidden') return "Ruxsat yo'q";
    return "Holatni yangilashda xatolik. Qayta urinib ko'ring.";
  };

  const handleMarkShipped = async (orderId) => {
    const order = orders.find(o => o.id === orderId);
    if (!order) return;

    const confirmed = await confirm({
      title: 'Jo\'natildi deb belgilash',
      message: 'Buyurtmani jo\'natildi deb belgilamoqchimisiz? Mijozga xabar yuboriladi.',
      type: 'info',
      confirmText: 'Jo\'natildi',
      cancelText: 'Bekor qilish'
    });

    if (confirmed) {
      try {
        // the customer is notified by updateOrderStatus
        await updateOrderStatus(orderId, 'shipped');
        toast.success('Buyurtma jo\'natildi deb belgilandi');
      } catch (error) {
        console.error('❌ Failed to mark as shipped:', error);
        toast.error(statusErrorMessage(error));
      }
    }
  };

  const handleMarkDelivered = async (orderId) => {
    const order = orders.find(o => o.id === orderId);
    if (!order) return;

    const confirmed = await confirm({
      title: 'Yetkazildi deb belgilash',
      message: 'Buyurtmani yetkazildi deb belgilamoqchimisiz? Mijozga xabar yuboriladi.',
      type: 'success',
      confirmText: 'Yetkazildi',
      cancelText: 'Bekor qilish'
    });

    if (confirmed) {
      try {
        // the customer is notified by updateOrderStatus
        await updateOrderStatus(orderId, 'delivered');
        toast.success('Buyurtma yetkazildi deb belgilandi');
      } catch (error) {
        console.error('❌ Failed to mark as delivered:', error);
        toast.error(statusErrorMessage(error));
      }
    }
  };

  // Refunded after shipping: the goods came back → stock, once
  const handleConfirmReturn = async (orderId) => {
    const order = orders.find(o => o.id === orderId);
    if (!order) return;
    const confirmed = await confirm({
      title: 'Qaytgan mahsulotni qabul qilish',
      message: "Pul Payme orqali qaytarilgan. Mahsulot sizga qaytib keldimi? Tasdiqlasangiz, buyurtmadagi mahsulotlar omborga qaytariladi (bir marta).",
      type: 'warning',
      confirmText: 'Qabul qilindi',
      cancelText: 'Bekor qilish'
    });
    if (!confirmed) return;
    try {
      const result = await confirmReturn(orderId);
      toast.success(result?.result === 'already_received' ? 'Mahsulot allaqachon qabul qilingan' : 'Mahsulot omborga qaytarildi');
    } catch (error) {
      console.error('❌ Failed to confirm return:', error);
      toast.error(error?.code === 'not_awaiting_return'
        ? `Buyurtma holati: ${getStatusLabel(error.status)}. Qaytarish kutilmayapti.`
        : "Qabul qilishda xatolik. Qayta urinib ko'ring.");
    }
  };

  return { handleApprove, handleUndoApproval, handleReject, handleMarkShipped, handleMarkDelivered, handleConfirmReturn, notifyReferrer };
}
