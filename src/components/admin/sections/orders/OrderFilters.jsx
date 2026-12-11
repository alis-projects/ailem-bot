export function OrderTypeFilters({ orders, filters }) {
  const { sourceFilter, setSourceFilter, statusFilter, setStatusFilter } = filters;
  // Count orders by source
  const cashOrdersCount = orders.filter(o => o.paymentMethod === 'cash').length;
  const onlineOrdersCount = orders.filter(o => o.paymentMethod !== 'cash').length;

  return (
    <>
      <select
        className="a-input"
        style={{ width: 'auto' }}
        value={sourceFilter}
        onChange={(e) => setSourceFilter(e.target.value)}
      >
        <option value="all">Barcha buyurtmalar ({orders.length})</option>
        <option value="online">Onlayn ({onlineOrdersCount})</option>
        <option value="cash">Naqd/POS ({cashOrdersCount})</option>
      </select>

      <select
        className="a-input"
        style={{ width: 'auto' }}
        value={statusFilter}
        onChange={(e) => setStatusFilter(e.target.value)}
      >
        <option value="all">Barcha holatlar</option>
        <option value="pending">Kutilmoqda ({orders.filter(o => o.status === 'pending').length})</option>
        <option value="approved">Tasdiqlangan ({orders.filter(o => o.status === 'approved').length})</option>
        <option value="shipped">Jo'natilgan ({orders.filter(o => o.status === 'shipped').length})</option>
        <option value="delivered">Yetkazilgan ({orders.filter(o => o.status === 'delivered').length})</option>
        <option value="completed">Bajarilgan ({orders.filter(o => o.status === 'completed').length})</option>
        <option value="rejected">Rad etilgan ({orders.filter(o => o.status === 'rejected').length})</option>
        <option value="return_pending">Qaytarish kutilmoqda ({orders.filter(o => o.status === 'return_pending').length})</option>
        <option value="refunded">Qaytarilgan ({orders.filter(o => o.status === 'refunded').length})</option>
      </select>
    </>
  );
}

export function OrderSearchFilters({ orders, filters }) {
  const { searchQuery, setSearchQuery, dateFrom, setDateFrom, dateTo, setDateTo, filteredOrders } = filters;

  return (
    <>
      {/* Search */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Qidirish: buyurtma raqami, ism yoki telefon"
          aria-label="Buyurtmalarni qidirish"
          className="a-input"
          style={{ minWidth: 280, flex: '1 1 280px', maxWidth: 420 }}
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            className="a-btn"
            style={{ padding: '4px 9px', fontSize: 11 }}
          >
            Qidiruvni tozalash
          </button>
        )}
      </div>

      {/* Date Range Filter */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-medium a-muted" title="Toshkent vaqti bo'yicha butun kunlar">Sana oralig'i (Toshkent vaqti):</span>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Sanadan"
            className="a-input"
            style={{ width: 'auto' }}
            placeholder="Dan"
          />
          <span className="a-faint">-</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Sanagacha"
            className="a-input"
            style={{ width: 'auto' }}
            placeholder="Gacha"
          />
        </div>
        {(dateFrom || dateTo) && (
          <button
            onClick={() => { setDateFrom(''); setDateTo(''); }}
            className="a-btn"
            style={{ padding: '4px 9px', fontSize: 11 }}
          >
            Sanalarni tozalash
          </button>
        )}
        <span className="ml-auto text-sm a-faint" data-testid="orders-count">
          {orders.length} tadan {filteredOrders.length} ta ko'rsatilmoqda
        </span>
      </div>
    </>
  );
}
