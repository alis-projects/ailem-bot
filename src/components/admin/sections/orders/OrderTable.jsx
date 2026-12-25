import { Package, Printer } from 'lucide-react';
import { formatPrice, formatDate, getStatusLabel } from '../../../../utils/helpers';
import { printShippingLabel } from '../../../../utils/shippingLabel';
import { printPackingSlip } from '../../../../utils/packingSlip';
import { isManualUnpaidApproval } from '../../../../utils/orderCard';
import { needsPaymeReview, pillClass } from './orderStatusDisplay';

export default function OrderTable({ filteredOrders, selection, actions, onOpenOrder }) {
  const { selectedOrders, visibleSelected, handleSelectAll, handleSelectOrder } = selection;
  const { handleApprove, handleUndoApproval, handleReject, handleMarkShipped, handleMarkDelivered, handleConfirmReturn } = actions;

  return (
    <div className="overflow-x-auto">
      <table className="a-table">
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                checked={filteredOrders.length > 0 && visibleSelected.length === filteredOrders.length}
                onChange={handleSelectAll}
                className="w-4 h-4 rounded"
                style={{ accentColor: 'var(--accent)' }}
              />
            </th>
            <th>Buyurtma ID</th>
            <th>Mijoz</th>
            <th>Sana</th>
            <th>Jami</th>
            <th>Holat</th>
            <th>Amallar</th>
          </tr>
        </thead>
        <tbody>
          {filteredOrders.length === 0 ? (
            <tr>
              <td colSpan="7" className="text-center a-faint" style={{ padding: '48px 24px' }}>
                Tanlangan filtr uchun buyurtma topilmadi
              </td>
            </tr>
          ) : (
            filteredOrders.map((order) => (
              <tr key={order.id} style={selectedOrders.includes(order.id) ? { background: 'var(--accent-weak)' } : undefined}>
                <td>
                  <input
                    type="checkbox"
                    checked={selectedOrders.includes(order.id)}
                    onChange={() => handleSelectOrder(order.id)}
                    className="w-4 h-4 rounded"
                    style={{ accentColor: 'var(--accent)' }}
                  />
                </td>
                <td className="a-num" style={{ fontWeight: 500, color: 'var(--text)' }}>
                  <div className="flex items-center gap-2">
                    #{order.id}
                    {order.paymentMethod === 'cash' && (
                      <span className="a-pill a-pill-ok">
                        POS
                      </span>
                    )}
                    {needsPaymeReview(order) && (
                      <span className="a-pill a-pill-danger" title={order.paymeReviewReason || ''}>
                        Payme: tekshiring
                      </span>
                    )}
                  </div>
                </td>
                <td style={{ color: 'var(--text)' }}>{order.userName}</td>
                <td className="a-muted">{formatDate(order.createdAt || order.date)}</td>
                <td className="a-num" style={{ fontWeight: 500, color: 'var(--text)' }}>{formatPrice(order.total)}</td>
                <td>
                  <span className={`a-pill ${pillClass(order.status)}`}>
                    {getStatusLabel(order.status)}
                  </span>
                  {isManualUnpaidApproval(order) && (
                    <span className="a-pill a-pill-warn ml-1">{"To'lov tasdiqlanmagan"}</span>
                  )}
                  {order.refund?.needs_reconciliation && (
                    <span className="a-pill a-pill-danger ml-1">Sverka talab qilinadi</span>
                  )}
                </td>
                <td>
                  <div className="flex gap-2 flex-wrap items-center">
                    <button
                      onClick={() => onOpenOrder(order)}
                      className="font-medium whitespace-nowrap"
                      style={{ color: 'var(--accent-ink)' }}
                    >
                      Ko'rish
                    </button>
                    {order.status === 'pending' && (
                      <>
                        <button
                          onClick={() => handleApprove(order.id)}
                          className="font-medium whitespace-nowrap"
                          style={{ color: 'var(--ok)' }}
                        >
                          Tasdiqlash
                        </button>
                        <button
                          onClick={() => handleReject(order.id)}
                          className="font-medium whitespace-nowrap"
                          style={{ color: 'var(--danger)' }}
                        >
                          Rad etish
                        </button>
                      </>
                    )}
                    {order.status === 'approved' && (
                      <>
                        <button
                          onClick={() => printPackingSlip(order)}
                          className="font-medium whitespace-nowrap flex items-center gap-1"
                          style={{ color: 'var(--warn)' }}
                        >
                          <Package className="w-4 h-4" />
                          Qadoqlash
                        </button>
                        <button
                          onClick={() => printShippingLabel(order)}
                          className="font-medium whitespace-nowrap flex items-center gap-1"
                          style={{ color: 'var(--ok)' }}
                        >
                          <Printer className="w-4 h-4" />
                          Yorliq
                        </button>
                        <button
                          onClick={() => handleMarkShipped(order.id)}
                          className="font-medium whitespace-nowrap"
                          style={{ color: 'var(--accent-ink)' }}
                        >
                          Jo'natildi
                        </button>
                        {isManualUnpaidApproval(order) && (
                          <button
                            onClick={() => handleUndoApproval(order.id)}
                            className="font-medium whitespace-nowrap"
                            style={{ color: 'var(--danger)' }}
                          >
                            Tasdiqni bekor qilish
                          </button>
                        )}
                      </>
                    )}
                    {order.status === 'return_pending' && (
                      <button
                        onClick={() => handleConfirmReturn(order.id)}
                        className="font-medium whitespace-nowrap"
                        style={{ color: 'var(--warn)' }}
                      >
                        Qabul qilindi
                      </button>
                    )}
                    {order.status === 'shipped' && (
                      <>
                        <button
                          onClick={() => printShippingLabel(order)}
                          className="font-medium whitespace-nowrap flex items-center gap-1"
                          style={{ color: 'var(--ok)' }}
                        >
                          <Printer className="w-4 h-4" />
                          Yorliq
                        </button>
                        <button
                          onClick={() => handleMarkDelivered(order.id)}
                          className="font-medium whitespace-nowrap"
                          style={{ color: 'var(--info)' }}
                        >
                          Yetkazildi
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
