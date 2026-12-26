import { useMemo, useState } from 'react';
import { APPROVE_REASON_LABEL } from './createOrderActions';

export function useBulkOrderActions({ orders, filteredOrders, approveOrder, rejectOrder, updateOrderStatus, notifyReferrer, confirm, toast }) {
  const [selectedOrders, setSelectedOrders] = useState([]);
  const [bulkAction, setBulkAction] = useState('');
  // Bulk operation loading state
  const [bulkProgress, setBulkProgress] = useState({ isProcessing: false, current: 0, total: 0, action: '' });

  const handleSelectOrder = (orderId) => {
    setSelectedOrders(prev =>
      prev.includes(orderId)
        ? prev.filter(id => id !== orderId)
        : [...prev, orderId]
    );
  };

  // Bulk actions apply only to the selected orders the current filter shows
  // (audit finding 4): a selection hidden by a filter change is never touched
  const visibleIds = useMemo(() => new Set(filteredOrders.map(o => o.id)), [filteredOrders]);
  const visibleSelected = useMemo(() => selectedOrders.filter(id => visibleIds.has(id)), [selectedOrders, visibleIds]);
  const hiddenSelectedCount = selectedOrders.length - visibleSelected.length;

  const handleSelectAll = () => {
    if (filteredOrders.length > 0 && visibleSelected.length === filteredOrders.length) {
      setSelectedOrders([]);
    } else {
      setSelectedOrders(filteredOrders.map(o => o.id));
    }
  };

  // Which status each bulk action applies to
  const BULK_ACTIONS = {
    'Approve': { label: 'Tasdiqlash', from: 'pending' },
    'Mark as Shipped': { label: 'Jo\'natildi', from: 'approved' },
    'Mark as Delivered': { label: 'Yetkazildi', from: 'shipped' },
    'Reject': { label: 'Rad etish', from: 'pending' }
  };
  // a refusal returned by the database operation (a known result code), as
  // opposed to a network / unexpected error
  const isServerRefusal = (err) => typeof err?.code === 'string' && /^[a-z_]+$/.test(err.code) && err.code !== 'failed';

  const handleBulkAction = async () => {
    const spec = BULK_ACTIONS[bulkAction];
    if (!spec || visibleSelected.length === 0) {
      toast.warning('Iltimos, buyurtmalar va amalni tanlang');
      return;
    }
    const action = bulkAction;
    // only what is selected AND visible now; status as the list shows it
    const targets = visibleSelected.map(id => orders.find(o => o.id === id)).filter(Boolean);
    const applicable = targets.filter(o => o.status === spec.from);
    const notApplicable = targets.length - applicable.length;

    if (applicable.length === 0) {
      toast.warning(`Tanlangan ${targets.length} ta buyurtmaning hech biri «${spec.label}» uchun mos holatda emas`);
      return;
    }

    const lines = [`«${spec.label}» ${applicable.length} ta buyurtmaga qo'llanadi.`];
    if (notApplicable) lines.push(`${notApplicable} tasi holati mos emas — o'tkazib yuboriladi.`);
    if (action === 'Approve') lines.push("Bu buyurtmalar uchun onlayn to'lov tasdiqlanmagan: pulni boshqa yo'l bilan olgan bo'lsangizgina tasdiqlang.");
    if (hiddenSelectedCount) lines.push(`Filtrda ko'rinmaydigan ${hiddenSelectedCount} ta tanlangan buyurtmaga tegilmaydi.`);
    const confirmed = await confirm({
      title: 'Ommaviy amal',
      message: lines.join(' '),
      reasonLabel: action === 'Approve' ? APPROVE_REASON_LABEL : null,
      type: action === 'Reject' ? 'danger' : 'info',
      confirmText: `${spec.label} (${applicable.length})`,
      cancelText: 'Bekor qilish'
    });
    if (!confirmed) return;

    setBulkProgress({ isProcessing: true, current: 0, total: applicable.length, action: spec.label });
    let updated = 0;
    let refused = 0;   // the database refused (status changed meanwhile, not allowed, no stock, …)
    let errors = 0;    // network / unexpected

    try {
      for (let i = 0; i < applicable.length; i++) {
        const orderId = applicable[i].id;
        setBulkProgress(prev => ({ ...prev, current: i + 1 }));
        try {
          if (action === 'Approve') {
            // same as a single approval: the referrer hears about the commission
            const res = await approveOrder(orderId, confirmed);
            await notifyReferrer(res?.referrer);
          }
          else if (action === 'Reject') await rejectOrder(orderId);
          else await updateOrderStatus(orderId, action === 'Mark as Shipped' ? 'shipped' : 'delivered');
          updated++;
        } catch (err) {
          console.error(`Failed to ${action} order ${orderId}:`, err);
          if (isServerRefusal(err)) refused++;
          else errors++;
        }
      }

      setSelectedOrders([]);
      setBulkAction('');

      const summary = `Yangilandi: ${updated} · Holati mos emas (o'tkazildi): ${notApplicable} · Server rad etdi: ${refused}` + (errors ? ` · Xato: ${errors}` : '');
      if (notApplicable || refused || errors) toast.warning(summary);
      else toast.success(summary);
    } catch (error) {
      console.error('❌ Bulk action failed:', error);
      toast.error('Ommaviy amal bajarilmadi. Qayta urinib ko\'ring.');
    } finally {
      setBulkProgress({ isProcessing: false, current: 0, total: 0, action: '' });
    }
  };

  return {
    selectedOrders, setSelectedOrders, bulkAction, setBulkAction, bulkProgress, visibleSelected,
    hiddenSelectedCount, handleSelectAll, handleSelectOrder, handleBulkAction
  };
}
