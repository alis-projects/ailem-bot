import { useEffect, useState } from 'react';

export function useOrderDetails({ orders, focusOrderId, onFocusOrderHandled, getBonusRecords, getOrderEvents }) {
  const [selectedOrder, setSelectedOrder] = useState(null);
  // opened from another section (customer card): show that order's card
  useEffect(() => {
    if (!focusOrderId || !orders?.length) return;
    const target = orders.find(o => String(o.dbId) === String(focusOrderId) || String(o.id) === String(focusOrderId));
    if (target) setSelectedOrder(target);
    onFocusOrderHandled?.();
  }, [focusOrderId, orders]);
  const [bonusRecords, setBonusRecords] = useState(null);

  // Bonus history of the open order (accruals, debt repayments, refunds, debts)
  useEffect(() => {
    let alive = true;
    setBonusRecords(null);
    if (!selectedOrder || !getBonusRecords) return undefined;
    getBonusRecords(selectedOrder)
      .then(r => { if (alive) setBonusRecords(r); })
      .catch(e => console.error('Failed to load bonus history:', e));
    return () => { alive = false; };
  }, [selectedOrder?.dbId, selectedOrder?.refundedAt, getBonusRecords]);

  // Recorded status changes of the open order («Holatlar tarixi»)
  const [statusEvents, setStatusEvents] = useState(null);
  useEffect(() => {
    let alive = true;
    setStatusEvents(null);
    if (!selectedOrder || !getOrderEvents) return undefined;
    getOrderEvents(selectedOrder)
      .then(r => { if (alive) setStatusEvents(r); })
      .catch(e => { console.error('Failed to load status history:', e); if (alive) setStatusEvents([]); });
    return () => { alive = false; };
  }, [selectedOrder?.dbId, selectedOrder?.status, getOrderEvents]);

  return { selectedOrder, setSelectedOrder, bonusRecords, statusEvents };
}
