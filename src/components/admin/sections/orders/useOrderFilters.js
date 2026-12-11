import { useMemo, useState } from 'react';
import { inTashkentDayRange, orderMatchesSearch } from '../../../../utils/orderFilters';

export function useOrderFilters(orders) {
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all'); // 'all', 'online', 'cash'
  // Date range filter
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // Search: order number, customer name, phone (works together with the filters)
  const [searchQuery, setSearchQuery] = useState('');

  const filteredOrders = useMemo(() => {
    return orders.filter(order => {
      // Status filter
      const matchesStatus = statusFilter === 'all' || order.status === statusFilter;

      // Source filter (online vs cash)
      const isCashOrder = order.paymentMethod === 'cash';
      const matchesSource = sourceFilter === 'all' ||
        (sourceFilter === 'cash' && isCashOrder) ||
        (sourceFilter === 'online' && !isCashOrder);

      // Date filter: whole Tashkent calendar days, inclusive (audit finding 6)
      const matchesDate = inTashkentDayRange(order.createdAt || order.date, dateFrom, dateTo);

      return matchesStatus && matchesSource && matchesDate && orderMatchesSearch(order, searchQuery);
    });
  }, [orders, statusFilter, sourceFilter, dateFrom, dateTo, searchQuery]);

  return {
    statusFilter, setStatusFilter, sourceFilter, setSourceFilter,
    dateFrom, setDateFrom, dateTo, setDateTo, searchQuery, setSearchQuery, filteredOrders
  };
}
