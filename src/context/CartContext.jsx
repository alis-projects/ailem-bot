import { createContext, useState, useEffect, useContext, useRef, useCallback } from 'react';
import { UserContext } from './UserContext';
import { addLines, findLine, sameLine, toLines } from '../utils/cartLines';
import {
  CART_KEYS, changeCart, guestLinesLeft, hasUnsavedChanges, readCart, syncAccountCart, takePaidOrder
} from '../utils/cartStore';

const SAVE_DELAY_MS = 500;
const NO_LINES = [];
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const CartContext = createContext();

// The cart itself lives in src/utils/cartStore.js, shared by all tabs; this
// shows it and decides when to exchange it with the account cart.
export const CartProvider = ({ children }) => {
  const { user } = useContext(UserContext);
  // undefined until the user is known, null for a guest
  const customerId = user?.id ? (user.isGuest ? null : user.id) : undefined;
  const [shown, setShown] = useState({ customerId: undefined, items: NO_LINES });
  // Right after a change of customer it still holds the previous one's lines
  const cartItems = shown.customerId === customerId ? shown.items : NO_LINES;
  const [syncFailed, setSyncFailed] = useState(false);
  const [leftOutLines, setLeftOutLines] = useState(0);
  const shownCustomer = useRef(customerId);
  const timer = useRef(null);

  const refresh = useCallback(() => {
    const next = customerId === undefined ? [] : readCart(customerId);
    setShown(prev => (prev.customerId === customerId && sameJson(prev.items, next) ? prev : { customerId, items: next }));
    setLeftOutLines(customerId ? guestLinesLeft(customerId) : 0);
  }, [customerId]);

  const sync = useCallback(async () => {
    clearTimeout(timer.current);
    if (!customerId) return;
    let failed = false;
    try {
      await syncAccountCart(customerId);
    } catch (error) {
      console.error('Cart sync failed:', error);
      failed = hasUnsavedChanges(customerId);
    }
    if (shownCustomer.current !== customerId) return;
    setSyncFailed(failed);
    refresh();
  }, [customerId, refresh]);

  useEffect(() => {
    shownCustomer.current = customerId;
    setSyncFailed(false);
    refresh();
    sync();
    const onStorage = ({ key }) => { if (key === null || CART_KEYS.includes(key)) refresh(); };
    const onVisible = () => { if (document.visibilityState === 'visible') sync(); };
    window.addEventListener('storage', onStorage);
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      shownCustomer.current = undefined;
      clearTimeout(timer.current);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [customerId, refresh, sync]);

  // Stored at once, sent to the account after a short pause
  const change = useCallback((edit) => {
    if (customerId === undefined) return;
    edit(customerId);
    refresh();
    clearTimeout(timer.current);
    if (customerId) timer.current = setTimeout(sync, SAVE_DELAY_MS);
  }, [customerId, refresh, sync]);

  const addToCart = (product, quantity = 1, selectedColor = null, selectedSize = null, variantPrice = null, variantId = null) => {
    const [line] = toLines([{
      ...product,
      price: variantPrice !== null ? variantPrice : product.price,
      variantPrice, // the variant's own price, for reference
      basePrice: product.price,
      quantity,
      selectedColor,
      selectedSize,
      variantId: variantId || null, // permanent variant id (sent to checkout)
      cartItemId: Date.now() + Math.random()
    }]);
    if (line) change(id => changeCart(id, lines => addLines(lines, [line])));
  };

  const setQuantity = (cartItemId, quantity) => {
    const shown = cartItems.find(item => item.cartItemId === cartItemId);
    if (!shown) return;
    change(id => changeCart(id, lines => {
      const line = findLine(lines, shown);
      if (quantity < 1) return lines.filter(l => !sameLine(l, shown));
      return line ? lines.map(l => (l === line ? { ...l, quantity } : l)) : [...lines, { ...shown, quantity }];
    }));
  };
  const removeFromCart = (cartItemId) => setQuantity(cartItemId, 0);

  const clearPaidOrder = useCallback((orderId, items) => {
    change(id => takePaidOrder(id, orderId, items));
  }, [change]);

  const getCartItemsCount = () => cartItems.reduce((count, item) => count + item.quantity, 0);

  return (
    <CartContext.Provider value={{
      cartItems,
      addToCart,
      removeFromCart,
      updateQuantity: setQuantity,
      clearPaidOrder,
      getCartItemsCount,
      syncFailed,      // changes are kept in this browser but not in the account
      leftOutLines,    // guest lines that did not fit into the account cart
      retrySync: sync
    }}>
      {children}
    </CartContext.Provider>
  );
};
