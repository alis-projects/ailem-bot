import { createContext, useState, useEffect, useContext, useRef, useCallback } from 'react';
import { saveToLocalStorage, loadFromLocalStorage } from '../utils/helpers';
import { usersAPI } from '../services/api';
import { UserContext } from './UserContext';

const withoutBulkPricing = ({ volume_pricing, variants, ...item }) => ({
  ...item,
  ...(variants !== undefined && {
    variants: Array.isArray(variants)
      ? variants.map(variant => {
        if (!variant) return variant;
        const { volume_pricing, ...data } = variant;
        return data;
      })
      : variants
  })
});

export const CartContext = createContext();

export const CartProvider = ({ children }) => {
  const { user } = useContext(UserContext);
  const [cartItems, setCartItems] = useState([]);
  const [cartLoaded, setCartLoaded] = useState(false);

  // Load cart from Supabase or localStorage on user change
  useEffect(() => {
    if (!user?.id) return;

    const userId = user.id; // Capture ID to avoid closure issues

    const loadCart = async () => {
      try {
        // For logged-in users, load from Supabase.
        // getSelf (RPC) reads only the caller's own row — customers use the anon
        // key, for which blanket SELECT on `users` is blocked by RLS.
        if (!user?.isGuest) {
          const userData = await usersAPI.getSelf();
          const dbCart = (userData?.cart || []).map(withoutBulkPricing);
          const localCart = loadFromLocalStorage('cart', []).map(withoutBulkPricing);

          // Use localStorage if it has data, otherwise use database
          const userCart = localCart.length > 0 ? localCart : dbCart;
          console.log('📥 Loading cart:', { local: localCart.length, db: dbCart.length, using: userCart.length });
          setCartItems(userCart);

          // If we used localStorage, sync it back to database
          if (localCart.length > 0 && JSON.stringify(localCart) !== JSON.stringify(dbCart)) {
            usersAPI.updateCart(userId, localCart)
              .then(() => {
                console.log('🔄 Synced localStorage cart to Supabase');
                // Clear localStorage after successful sync
                saveToLocalStorage('cart', []);
              })
              .catch(err => console.error('❌ Failed to sync cart to Supabase:', err));
          }
        } else {
          // Guest user - load from localStorage only
          const guestCart = loadFromLocalStorage('cart', []).map(withoutBulkPricing);
          setCartItems(guestCart);
        }
      } catch (err) {
        console.error('❌ Failed to load cart:', err);
        // Fallback to localStorage
        const savedCart = loadFromLocalStorage('cart', []).map(withoutBulkPricing);
        setCartItems(savedCart);
      } finally {
        setCartLoaded(true);
      }
    };

    loadCart();
  }, [user?.id]); // Only depend on user.id, not entire user object

  // Save cart to localStorage immediately, debounce Supabase sync
  const syncTimer = useRef(null);
  useEffect(() => {
    if (!cartLoaded || !user?.id) return;

    const userId = user.id;

    // Save to localStorage immediately (fast, no network)
    saveToLocalStorage('cart', cartItems);

    // Debounce Supabase sync - wait 500ms after last change
    if (!user?.isGuest) {
      clearTimeout(syncTimer.current);
      syncTimer.current = setTimeout(() => {
        usersAPI.updateCart(userId, cartItems)
          .then(() => console.log('💾 Cart synced to Supabase'))
          .catch(err => {
            console.error('❌ Failed to sync cart to Supabase:', err);
            console.log('💾 Cart saved to localStorage as fallback');
          });
      }, 500);
    }

    return () => clearTimeout(syncTimer.current);
  }, [cartItems, user?.id, cartLoaded]);

  const addToCart = (product, quantity = 1, selectedColor = null, selectedSize = null, variantPrice = null, variantId = null) => {
    setCartItems(prev => {
      // Same line = same product and the same variant (by its permanent id
      // when known; old lines without one by colour + size)
      const existingItemIndex = prev.findIndex(
        item =>
          item.id === product.id && (
            variantId && item.variantId
              ? item.variantId === variantId
              : item.selectedColor === selectedColor && item.selectedSize === selectedSize
          )
      );

      if (existingItemIndex > -1) {
        // Update quantity if item exists
        const updated = [...prev];
        updated[existingItemIndex].quantity += quantity;
        return updated;
      } else {
        // Add new item with variant price if available
        // Use variantPrice if provided, otherwise fall back to product price
        const effectivePrice = variantPrice !== null ? variantPrice : product.price;

        return [...prev, {
          ...withoutBulkPricing(product),
          price: effectivePrice, // Override price with variant price
          variantPrice: variantPrice, // Store original variant price for reference
          basePrice: product.price, // Store base product price
          quantity,
          selectedColor,
          selectedSize,
          variantId: variantId || null, // permanent variant id (sent to checkout)
          cartItemId: Date.now() + Math.random() // Unique ID for cart item
        }];
      }
    });
  };

  const removeFromCart = (cartItemId) => {
    setCartItems(prev => prev.filter(item => item.cartItemId !== cartItemId));
  };

  const updateQuantity = (cartItemId, newQuantity) => {
    if (newQuantity < 1) {
      removeFromCart(cartItemId);
      return;
    }

    setCartItems(prev =>
      prev.map(item =>
        item.cartItemId === cartItemId
          ? { ...item, quantity: newQuantity }
          : item
      )
    );
  };

  const clearCart = useCallback(() => {
    setCartItems([]);
  }, []);

  const getCartItemsCount = () => {
    return cartItems.reduce((count, item) => count + item.quantity, 0);
  };

  return (
    <CartContext.Provider value={{
      cartItems,
      addToCart,
      removeFromCart,
      updateQuantity,
      clearCart,
      getCartItemsCount
    }}>
      {children}
    </CartContext.Provider>
  );
};
