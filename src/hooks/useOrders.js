import { useContext, useState, useEffect } from 'react';
import { UserContext } from '../context/UserContext';
import { ordersAPI } from '../services/api';

export const useOrders = () => {
  const { user } = useContext(UserContext);
  const [selfOrders, setSelfOrders] = useState(null);
  const userId = user?.id;
  const customerId = userId && !user.isGuest && !String(userId).startsWith('guest-') ? userId : null;

  // The storefront always uses the signed-in buyer's own orders.
  useEffect(() => {
    let active = true;
    if (customerId) {
      ordersAPI.getUserOrdersSelf(customerId)
        .then(orders => { if (active) setSelfOrders({ customerId, orders }); })
        .catch(err => {
          console.error('❌ Failed to load your orders:', err);
          if (active && err.code === 'CUSTOMER_CHANGED') setSelfOrders({ customerId, orders: [], customerChanged: true });
        });
    } else {
      setSelfOrders(null);
    }
    return () => { active = false; };
  }, [customerId]);

  const own = selfOrders?.customerId === customerId ? selfOrders : null;
  const orders = own?.orders ?? [];

  const getUserOrders = () => {
    return orders.filter(order => order.userId === customerId);
  };

  const getOrderById = (orderId) => {
    // Search by id (order_number) first, then fallback to dbId (UUID)
    return orders.find(order => order.id === orderId || order.dbId === orderId);
  };

  const getOrdersByStatus = (status) => {
    return orders.filter(order => order.status === status);
  };

  const getPendingOrders = () => {
    return getOrdersByStatus('pending');
  };

  return {
    orders,
    customerChanged: Boolean(own?.customerChanged), // somebody else is signed in now
    getUserOrders,
    getOrderById,
    getOrdersByStatus,
    getPendingOrders
  };
};
