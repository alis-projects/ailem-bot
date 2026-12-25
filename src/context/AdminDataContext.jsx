'use client';

import { createContext, useCallback, useContext, useState, useEffect, useMemo, useRef } from 'react';
import { ordersAPI, usersAPI } from '../services/api';
import { logAuditAction, AUDIT_ACTIONS } from '../services/auditLog';
import { CatalogContext } from './CatalogContext';
import { AdminSessionContext } from './AdminSessionContext';

export const AdminDataContext = createContext();

export function AdminDataProvider({ children }) {
  const { adminId } = useContext(AdminSessionContext);
  // A different administrator starts with empty private state.
  return <AdminDataSession key={adminId} adminId={adminId}>{children}</AdminDataSession>;
}

function AdminDataSession({ adminId, children }) {
  const { refreshCatalog } = useContext(CatalogContext);
  const [orders, setOrders] = useState([]);
  const [users, setUsers] = useState([]);
  const [adminLoading, setAdminLoading] = useState(Boolean(adminId));
  // Failed order/user loads are distinct from empty lists.
  const [adminLoadError, setAdminLoadError] = useState(null);

  // Scope of the latest list requests for this mounted admin session.
  const loadVersion = useRef(0);
  const usersVersion = useRef(0);
  const loadDeferredData = useCallback(async () => {
    if (!adminId) return;
    const version = ++loadVersion.current;
    const usersRequest = ++usersVersion.current;
    setAdminLoading(true);
    const [ordersResult, usersResult] = await Promise.allSettled([
      ordersAPI.getAll(),
      usersAPI.getAll(),
    ]);
    if (version !== loadVersion.current) return;

    const failed = [];
    if (ordersResult.status === 'fulfilled') setOrders(ordersResult.value || []);
    else {
      console.error('Orders error:', ordersResult.reason);
      failed.push('orders');
    }
    if (usersRequest === usersVersion.current) {
      if (usersResult.status === 'fulfilled') setUsers(usersResult.value || []);
      else {
        console.error('Users error:', usersResult.reason);
        failed.push('users');
      }
    }
    setAdminLoadError(failed.length ? failed : null);
    setAdminLoading(false);
  }, [adminId]);

  useEffect(() => {
    loadDeferredData();
    return () => {
      loadVersion.current += 1;
      usersVersion.current += 1;
    };
  }, [loadDeferredData]);

  // Order management
  const addOrder = async (order) => {
    try {
      const newOrder = await ordersAPI.create(order);
      setOrders(prev => [newOrder, ...prev]);
      return newOrder;
    } catch (err) {
      console.error('Failed to add order:', err);
      throw err;
    }
  };

  // «Jo'natildi» / «Yetkazildi»: checked by the database (approved → shipped →
  // delivered only, and only if the order is still in the status this list
  // shows). Throws an Error with .code ('not_allowed' / 'status_changed' /
  // 'not_found' / 'forbidden') and .status (current) when nothing changed.
  const updateOrderStatus = async (orderId, status) => {
    try {
      const order = orders.find(o => o.id === orderId || o.dbId === orderId);
      const result = await ordersAPI.setStatus(order?.dbId || orderId, order?.status, status);
      if (result?.result !== 'ok' && result?.result !== 'already') {
        const err = new Error(`status_${result?.result || 'failed'}`);
        err.code = result?.result || 'failed';
        err.status = result?.status;
        // show the real status in the list
        try {
          const fresh = await ordersAPI.getById(order?.dbId || orderId);
          setOrders(prev => prev.map(o => (o.id === orderId || o.dbId === orderId) ? fresh : o));
        } catch (e) {
          console.error('Failed to reload order:', e);
        }
        throw err;
      }
      const updatedOrder = await ordersAPI.getById(order?.dbId || orderId);
      setOrders(prev =>
        prev.map(o =>
          // Match by id (order_number) or dbId (UUID)
          (o.id === orderId || o.dbId === orderId) ? updatedOrder : o
        )
      );
      if (result.result === 'already') return updatedOrder;

      // Send notification to customer for shipped and delivered status
      if (order && (status === 'shipped' || status === 'delivered')) {
        try {
          const { notifyUserOrderStatus } = await import('../services/telegram');
          await notifyUserOrderStatus(updatedOrder, status);
          console.log(`✅ Customer notified about order ${status}`);
        } catch (notifError) {
          console.error('❌ Failed to send customer notification:', notifError);
          // Don't fail the status update if notification fails
        }
      }

      return updatedOrder;
    } catch (err) {
      console.error('Failed to update order status:', err);
      throw err;
    }
  };

  // Manual approval runs in the database (admin_approve_order): stock check,
  // status change, stock deduction and bonuses in ONE transaction, exactly once
  // (the same fulfillment Payme/Click use). Throws an Error with .code
  // 'insufficient_stock' (+ .items) / 'already_fulfilled' / 'not_pending' /
  // 'payment_open' (the customer is paying through Payme) / 'reason_required' /
  // 'not_found' when nothing was changed. Returns { referrer } when a referral
  // commission was credited (for the Telegram notification).
  // Bonus balances change in the database on approve (buyer + referrer
  // credited), refund and return: reload the users list so «Foydalanuvchilar»
  // (balance, «Bonus ayirish» check) does not show the old numbers. Never throws.
  const refreshUsers = async () => {
    const version = ++usersVersion.current;
    try {
      const fresh = await usersAPI.getAll();
      if (version === usersVersion.current && Array.isArray(fresh)) setUsers(fresh);
    } catch (e) {
      console.error('Failed to reload users:', e);
    }
  };

  const approveOrder = async (orderId, reason) => {
    const order = orders.find(o => o.id === orderId || o.dbId === orderId);
    const result = await ordersAPI.approveAsAdmin(order?.dbId || orderId, reason);
    if (result?.result !== 'approved') {
      const err = new Error(`approve_${result?.result || 'failed'}`);
      err.code = result?.result || 'failed';
      err.items = result?.items || [];
      err.status = result?.status;
      throw err;
    }

    // Reflect the database state (order + stock) in the admin lists
    try {
      const fresh = await ordersAPI.getById(order?.dbId || orderId);
      setOrders(prev => prev.map(o => (o.id === orderId || o.dbId === orderId) ? fresh : o));
    } catch (e) {
      console.error('Failed to reload approved order:', e);
    }
    try {
      await refreshCatalog();
    } catch (e) {
      console.error('Failed to reload products after approval:', e);
    }
    await refreshUsers();

    if (order) {
      try {
        const { notifyUserOrderStatus } = await import('../services/telegram');
        await notifyUserOrderStatus(order, 'approved');
      } catch (notifError) {
        console.error('❌ Failed to send customer notification:', notifError);
      }
    }
    return { referrer: result.referrer || null };
  };

  // Undo of a manual approval, decided in the database (admin_undo_approval).
  // Throws with .code 'not_approved' / 'not_manual' / 'reason_required' /
  // 'not_found' when nothing changed; a repeated undo is not an error.
  const undoApproval = async (orderId, reason) => {
    const order = orders.find(o => o.id === orderId || o.dbId === orderId);
    const ref = order?.dbId || orderId;
    const result = await ordersAPI.undoApproval(ref, reason);
    const done = result?.result === 'undone' || result?.result === 'already_undone';
    try {
      const fresh = await ordersAPI.getById(ref);
      setOrders(prev => prev.map(o => (o.id === orderId || o.dbId === orderId) ? fresh : o));
    } catch (e) {
      console.error('Failed to reload order after undoing its approval:', e);
    }
    if (!done) {
      const err = new Error(`undo_approval_${result?.result || 'failed'}`);
      err.code = result?.result || 'failed';
      err.status = result?.status;
      throw err;
    }
    try {
      await refreshCatalog();
    } catch (e) {
      console.error('Failed to reload products after undoing an approval:', e);
    }
    await refreshUsers();
    if (order && result.result === 'undone') {
      try {
        const { notifyUserOrderStatus } = await import('../services/telegram');
        await notifyUserOrderStatus(order, 'rejected');
      } catch (notifError) {
        console.error('❌ Failed to send customer notification:', notifError);
      }
    }
    return result;
  };

  // «Rad etish» is decided in the database (admin_reject_order): only a
  // pending, unfulfilled order is rejected (a held bonus reservation is
  // released). An order already processed (paid or approved) is refused with
  // .code 'already_processed' and left unchanged — there is no return flow yet
  // that would give back stock and bonuses.
  const rejectOrder = async (orderId) => {
    const order = orders.find(o => o.id === orderId || o.dbId === orderId);
    const result = await ordersAPI.rejectAsAdmin(order?.dbId || orderId);
    if (result?.result !== 'rejected') {
      const err = new Error(`reject_${result?.result || 'failed'}`);
      err.code = result?.result || 'failed';
      err.status = result?.status;
      // the order as it is now, so the admin sees why and what to do instead
      try {
        const fresh = await ordersAPI.getById(order?.dbId || orderId);
        if (fresh) {
          err.order = fresh;
          setOrders(prev => prev.map(o => (o.id === orderId || o.dbId === orderId) ? fresh : o));
        }
      } catch (e) {
        console.error('Failed to reload order after a refused rejection:', e);
      }
      throw err;
    }
    try {
      const fresh = await ordersAPI.getById(order?.dbId || orderId);
      setOrders(prev => prev.map(o => (o.id === orderId || o.dbId === orderId) ? fresh : o));
    } catch (e) {
      console.error('Failed to reload rejected order:', e);
    }
    if (order) {
      try {
        const { notifyUserOrderStatus } = await import('../services/telegram');
        await notifyUserOrderStatus(order, 'rejected');
      } catch (notifError) {
        console.error('❌ Failed to send customer notification:', notifError);
      }
    }
  };

  // Returned goods of a refunded order were received: back to stock once
  // (admin_confirm_return). Throws with .code 'not_awaiting_return' /
  // 'not_found' when nothing changed; 'already_received' is not an error.
  // Bonus history / debts of one order, for the order card
  const getBonusRecords = async (order) => ordersAPI.getBonusRecords(order?.dbId || order?.id);
  // Recorded status changes of one order (order card «Holatlar tarixi»)
  const getOrderEvents = async (order) => ordersAPI.getStatusEvents(order?.dbId || order?.id);

  const confirmReturn = async (orderId) => {
    const order = orders.find(o => o.id === orderId || o.dbId === orderId);
    const result = await ordersAPI.confirmReturn(order?.dbId || orderId);
    if (result?.result !== 'received' && result?.result !== 'already_received') {
      const err = new Error(`confirm_return_${result?.result || 'failed'}`);
      err.code = result?.result || 'failed';
      err.status = result?.status;
      throw err;
    }
    try {
      const fresh = await ordersAPI.getById(order?.dbId || orderId);
      setOrders(prev => prev.map(o => (o.id === orderId || o.dbId === orderId) ? fresh : o));
    } catch (e) {
      console.error('Failed to reload order after return:', e);
    }
    let freshRefund = null;
    try {
      freshRefund = (await ordersAPI.getById(order?.dbId || orderId))?.refund || null;
    } catch { /* journal falls back below */ }
    try {
      await refreshCatalog();
    } catch (e) {
      console.error('Failed to reload products after return:', e);
    }
    await refreshUsers();
    if (result.result === 'received') {
      logAuditAction({
        action: AUDIT_ACTIONS.ORDER_RETURN_RECEIVED,
        entityType: 'order',
        entityId: order?.dbId || orderId,
        oldData: { status: 'return_pending' },
        // what the database recorded (fix-refund-stock-report.sql: partly / not returned)
        newData: { status: 'refunded', stock: freshRefund?.stock || 'returned' },
        metadata: { order_number: order?.orderNumber || orderId }
      });
    }
    return result;
  };

  const deleteOrder = async (orderId) => {
    try {
      await ordersAPI.delete(orderId);
      setOrders(prev => prev.filter(order => order.id !== orderId));
    } catch (err) {
      console.error('Failed to delete order:', err);
      throw err;
    }
  };

  // User management
  // Change a customer's bonus balance by `delta` on the server
  // (admin_adjust_bonus: admin check, never below 0, audit row in the same
  // transaction). Throws with .code when refused.
  const updateUserBonusPoints = async (userId, delta, reason) => {
    const result = await usersAPI.adjustBonus(userId, delta, reason);
    if (result?.result !== 'ok') {
      const err = new Error(`bonus_${result?.result || 'failed'}`);
      err.code = result?.result || 'failed';
      err.old = result?.old;
      throw err;
    }
    setUsers(prev =>
      prev.map(u =>
        u.id === userId
          ? { ...u, bonusPoints: result.new, bonus_points: result.new }
          : u
      )
    );
    return result;
  };

  // Change a user's role on the server and, only when it succeeded, update
  // that row in the list (so the row, the role filter and the counters are
  // current without a reload). Throws when the server refuses — the list then
  // keeps the previous role.
  const updateUserRole = async (userId, role) => {
    const saved = await usersAPI.updateRole(userId, role);
    const savedRole = saved?.role || role;
    setUsers(prev => prev.map(u => (u.id === userId ? { ...u, role: savedRole } : u)));
    return savedRole;
  };

  // Customer card: bonus history, debts and their order numbers (admins only)
  const getUserBonusAccount = (userId) => usersAPI.getBonusAccount(userId);

  const contextValue = useMemo(() => ({
    orders,
    addOrder,
    updateOrderStatus,
    approveOrder,
    undoApproval,
    rejectOrder,
    confirmReturn,
    getBonusRecords,
    getOrderEvents,
    deleteOrder,
    users,
    updateUserBonusPoints,
    updateUserRole,
    getUserBonusAccount,
    adminLoading,
    adminLoadError,
    reloadAdminData: loadDeferredData,
  }), [orders, users, adminLoading, adminLoadError, loadDeferredData, refreshCatalog]);

  return <AdminDataContext.Provider value={contextValue}>{children}</AdminDataContext.Provider>;
}
