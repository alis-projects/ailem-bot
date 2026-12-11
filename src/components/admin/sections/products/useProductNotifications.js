import { useConfirm } from '../../../../context/ConfirmContext';
import { useToast } from '../../../../context/ToastContext';

export function useProductNotifications(users) {
  const toast = useToast();
  const confirm = useConfirm();

  return async (product, testMode = false) => {
    if (testMode) {
      // Test mode: send only to admin
      const chatId = localStorage.getItem('admin_telegram_chat_id') || '8370090674';
      if (!chatId) return;

      try {
        toast.info('Test bildirishnoma yuborilmoqda...');
        const { sendTelegramPhoto } = await import('../../../../services/telegram');
        const price = Number(product.price).toLocaleString('uz-UZ').replace(/,/g, ' ');
        const caption = `🆕 <b>Yangi mahsulot!</b>\n\n<b>${product.name}</b>\n💰 ${price} so'm`;
        const result = await sendTelegramPhoto(chatId.trim(), product.image, caption);
        if (result.success) {
          toast.success('Test bildirishnoma yuborildi!');
        } else {
          toast.error(`Yuborilmadi: ${result.error}`);
          // Clear saved chat ID if it failed (might be wrong)
          localStorage.removeItem('admin_telegram_chat_id');
        }
      } catch (error) {
        console.error('❌ Failed to send test notification:', error);
        toast.error('Test bildirishnoma yuborishda xatolik');
      }
      return;
    }

    // Full mode: send to all users
    const confirmed = await confirm({
      title: 'Bildirishnoma yuborish',
      message: `"${product.name}" haqida barcha foydalanuvchilarga (${users.length} ta) bildirishnoma yuborilsinmi?`,
      confirmText: 'Hammaga yuborish',
      cancelText: 'Bekor qilish'
    });

    if (!confirmed) return;

    try {
      toast.info('Bildirishnomalar yuborilmoqda...');
      const { notifyAllUsersNewProduct } = await import('../../../../services/telegram');
      const result = await notifyAllUsersNewProduct(product, users);
      toast.success(`${result.sent} ta foydalanuvchiga yuborildi`);
      if (result.failed > 0) {
        toast.warning(`${result.failed} ta yuborilmadi`);
      }
    } catch (error) {
      console.error('❌ Failed to send notifications:', error);
      toast.error('Bildirishnoma yuborishda xatolik');
    }
  };
}
