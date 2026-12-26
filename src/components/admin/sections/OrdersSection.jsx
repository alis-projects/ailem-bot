import { useContext, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { AdminContext } from '../../../context/AdminContext';
import { useToast } from '../../../context/ToastContext';
import { useConfirm } from '../../../context/ConfirmContext';
import OrderBulkControls from './orders/OrderBulkControls';
import OrderDetails from './orders/OrderDetails';
import OrderExportMenu from './orders/OrderExportMenu';
import { OrderSearchFilters, OrderTypeFilters } from './orders/OrderFilters';
import OrderTable from './orders/OrderTable';
import { createOrderActions } from './orders/createOrderActions';
import { useBulkOrderActions } from './orders/useBulkOrderActions';
import { useOrderDetails } from './orders/useOrderDetails';
import { useOrderFilters } from './orders/useOrderFilters';

const OrdersSection = ({ onImageClick, focusOrderId = null, onFocusOrderHandled }) => {
  const { orders, approveOrder, undoApproval, rejectOrder, updateOrderStatus, loadAllData, confirmReturn, getBonusRecords, getOrderEvents } = useContext(AdminContext);
  const toast = useToast();
  const confirm = useConfirm();
  const filters = useOrderFilters(orders);
  const { statusFilter, filteredOrders } = filters;
  const { selectedOrder, setSelectedOrder, bonusRecords, statusEvents } = useOrderDetails({
    orders, focusOrderId, onFocusOrderHandled, getBonusRecords, getOrderEvents
  });
  const actions = createOrderActions({ orders, approveOrder, undoApproval, rejectOrder, updateOrderStatus, confirmReturn, confirm, toast });
  const bulk = useBulkOrderActions({
    orders, filteredOrders, approveOrder, rejectOrder, updateOrderStatus, notifyReferrer: actions.notifyReferrer, confirm, toast
  });
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await loadAllData();
    } catch (error) {
      console.error('❌ Failed to refresh orders:', error);
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="a-card">
      <div className="a-card-h" style={{ flexWrap: 'wrap', gap: 12 }}>
        <h3>Buyurtmalarni boshqarish</h3>
        <div className="flex gap-2">
          <button
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="a-btn disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RotateCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            Yangilash
          </button>

          <OrderExportMenu filteredOrders={filteredOrders} statusFilter={statusFilter} />

          <OrderTypeFilters orders={orders} filters={filters} />
        </div>
      </div>

      <div className="p-4 space-y-4" style={{ borderBottom: '1px solid var(--border)' }}>
        <OrderSearchFilters orders={orders} filters={filters} />

        <OrderBulkControls orders={orders} bulk={bulk} />
      </div>

      <OrderTable
        filteredOrders={filteredOrders}
        selection={bulk}
        actions={actions}
        onOpenOrder={setSelectedOrder}
      />

      {/* Order Details Modal */}
      {selectedOrder && (
        <OrderDetails
          selectedOrder={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          bonusRecords={bonusRecords}
          statusEvents={statusEvents}
        />
      )}
    </div>
  );
};

export default OrdersSection;
