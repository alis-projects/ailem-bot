import { Package, Printer } from 'lucide-react';
import { printMultipleLabels } from '../../../../utils/shippingLabel';
import { printMultiplePackingSlips } from '../../../../utils/packingSlip';

export default function OrderBulkControls({ orders, bulk }) {
  const {
    bulkProgress, selectedOrders, visibleSelected, hiddenSelectedCount, bulkAction,
    setBulkAction, handleBulkAction, setSelectedOrders
  } = bulk;

  return (
    <>
      {/* Bulk Operation Progress */}
      {bulkProgress.isProcessing && (
        <div className="p-4 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
              {bulkProgress.action}: {bulkProgress.current} / {bulkProgress.total}
            </span>
            <span className="text-sm a-num a-muted">
              {Math.round((bulkProgress.current / bulkProgress.total) * 100)}%
            </span>
          </div>
          <div className="w-full rounded-full h-2.5" style={{ background: 'var(--border)' }}>
            <div
              className="h-2.5 rounded-full transition-all duration-300"
              style={{ width: `${(bulkProgress.current / bulkProgress.total) * 100}%`, background: 'var(--accent)' }}
            />
          </div>
          <p className="text-xs mt-2 a-muted">Buyurtmalar qayta ishlanmoqda, iltimos kuting...</p>
        </div>
      )}

      {selectedOrders.length > 0 && !bulkProgress.isProcessing && (
        <div className="flex items-center gap-3 p-3 rounded-lg flex-wrap" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
          <span className="text-sm font-semibold" style={{ color: 'var(--text)' }} data-testid="bulk-selected">
            {visibleSelected.length} ta buyurtma tanlandi
          </span>
          {hiddenSelectedCount > 0 && (
            <span className="text-xs a-muted" data-testid="bulk-hidden">
              (+{hiddenSelectedCount} ta filtrda yashirin — ularga amal qo'llanmaydi)
            </span>
          )}
          <button
            onClick={() => {
              const ordersToPrint = orders.filter(o => visibleSelected.includes(o.id));
              printMultiplePackingSlips(ordersToPrint);
            }}
            disabled={visibleSelected.length === 0}
            className="a-btn disabled:opacity-50"
          >
            <Package className="w-4 h-4" />
            Qadoqlash {visibleSelected.length}
          </button>
          <button
            onClick={() => {
              const ordersToPrint = orders.filter(o => visibleSelected.includes(o.id));
              printMultipleLabels(ordersToPrint);
            }}
            disabled={visibleSelected.length === 0}
            className="a-btn disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            Yorliq {visibleSelected.length}
          </button>
          <select
            value={bulkAction}
            onChange={(e) => setBulkAction(e.target.value)}
            className="a-input"
            style={{ width: 'auto' }}
          >
            <option value="">Amalni tanlang</option>
            <option value="Approve">Tasdiqlash</option>
            <option value="Mark as Shipped">Jo'natildi deb belgilash</option>
            <option value="Mark as Delivered">Yetkazildi deb belgilash</option>
            <option value="Reject">Rad etish</option>
          </select>
          <button
            onClick={handleBulkAction}
            disabled={!bulkAction || bulkProgress.isProcessing || visibleSelected.length === 0}
            className="a-btn a-btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {bulkProgress.isProcessing ? 'Bajarilmoqda...' : 'Qo\'llash'}
          </button>
          <button
            onClick={() => setSelectedOrders([])}
            className="a-btn"
          >
            Tozalash
          </button>
        </div>
      )}
    </>
  );
}
