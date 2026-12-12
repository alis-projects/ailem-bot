import { createContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { usersAPI } from '../services/api';
import { generateReferralCode, saveToLocalStorage, loadFromLocalStorage, removeFromLocalStorage } from '../utils/helpers';

export const UserContext = createContext();

const normalizeId = (value) => {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : String(value);
};

const normalizeFavorites = (value) => {
  if (!Array.isArray(value)) return [];

  const unique = new Set();
  for (const item of value) {
    const normalized = normalizeId(item);
    if (normalized) {
      unique.add(normalized);
    }
  }

  return Array.from(unique);
};

async function mergeGuestFavorites(account) {
  const saved = normalizeFavorites(account.favorites);
  const guest = normalizeFavorites(loadFromLocalStorage('favorites', [])).slice(0, 500);
  if (!guest.length) return saved;

  try {
    const merged = await usersAPI.mergeGuestFavorites(guest);
    if (merged?.id !== account.id) return saved;
    const submitted = new Set(guest);
    const remaining = normalizeFavorites(loadFromLocalStorage('favorites', [])).filter(id => !submitted.has(id));
    if (remaining.length) saveToLocalStorage('favorites', remaining);
    else removeFromLocalStorage('favorites');
    return normalizeFavorites(merged.favorites);
  } catch (error) {
    console.error('Failed to merge guest favorites:', error);
    return saved;
  }
}

export const UserProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [favorites, setFavorites] = useState([]); // Start empty, load from Supabase
  const [loading, setLoading] = useState(true);

  // Use ref to avoid recreating callbacks when user changes
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Initialize user — check for cached session or default to guest
  useEffect(() => {
    initializeUser();
  }, []);

  // Save favorites to localStorage only for guest users
  useEffect(() => {
    if (user?.isGuest) {
      saveToLocalStorage('favorites', favorites);
    }
  }, [favorites, user?.isGuest]);

  const initializeUser = async () => {
    try {
      setLoading(true);

      // Check for cached logged-in user
      const cachedUser = loadFromLocalStorage('cachedUser');
      if (cachedUser && cachedUser.telegramId) {
        console.log('🔵 Restoring cached user session:', cachedUser.name);
        setUser(cachedUser);

        // Load favorites for logged-in users from the server (/api/me, session
        // cookie) — customers never read `users` directly.
        try {
          const dbUser = await usersAPI.getSelf();
          if (dbUser?.id === cachedUser.id) {
            const dbFavorites = await mergeGuestFavorites(dbUser);
            if (loadFromLocalStorage('cachedUser')?.id !== cachedUser.id) return;
            setFavorites(dbFavorites);

            // Update cached user with latest data from DB
            const updatedUser = {
              ...cachedUser,
              bonusPoints: dbUser.bonus_points ?? cachedUser.bonusPoints,
              referrals: dbUser.referrals ?? cachedUser.referrals,
              referredBy: dbUser.referred_by ?? null,
              totalOrders: dbUser.total_orders ?? cachedUser.totalOrders,
              phone: dbUser.phone || cachedUser.phone,
              role: dbUser.role || cachedUser.role
            };
            setUser(updatedUser);
            saveToLocalStorage('cachedUser', updatedUser);
          } else {
            // No row (e.g. deleted) — fall back to cached favorites
            const cachedFavs = normalizeFavorites(loadFromLocalStorage('favorites', []));
            setFavorites(cachedFavs);
          }
        } catch (err) {
          console.error('Failed to refresh user data from Supabase:', err);
          // Use cached favorites as fallback
          const cachedFavs = normalizeFavorites(loadFromLocalStorage('favorites', []));
          setFavorites(cachedFavs);
        }
        return;
      }

      // Default to guest user
      console.log('👤 Starting as guest user');
      const guestUser = {
        id: 'guest-' + Date.now(),
        name: 'Mehmon',
        username: 'guest',
        isGuest: true,
        bonusPoints: 0,
        referralCode: null,
        referrals: 0,
        referredBy: null,
        role: 'customer'
      };

      setUser(guestUser);

      // Load guest favorites from localStorage
      const guestFavorites = normalizeFavorites(loadFromLocalStorage('favorites', []));
      setFavorites(guestFavorites);

    } catch (err) {
      console.error('Failed to initialize user:', err);
      // Fallback to guest user
      const guestUser = {
        id: 'guest-' + Date.now(),
        name: 'Mehmon',
        username: 'guest',
        isGuest: true,
        bonusPoints: 0,
        referralCode: null,
        referrals: 0,
        referredBy: null,
        role: 'customer'
      };
      setUser(guestUser);
      const guestFavorites = normalizeFavorites(loadFromLocalStorage('favorites', []));
      setFavorites(guestFavorites);
    } finally {
      setLoading(false);
    }
  };

  // Login via Telegram Login Widget
  const loginWithTelegram = useCallback(async (telegramData) => {
    try {
      const response = await fetch('/api/auth/telegram-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(telegramData)
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Login failed');
      }

      const { user: appUser } = await response.json();

      // Merge guest cart before switching user
      const guestCart = loadFromLocalStorage('cart', []);

      const loggedInUser = {
        ...appUser,
        isGuest: false
      };

      const dbFavorites = await mergeGuestFavorites(appUser);
      setUser(loggedInUser);
      saveToLocalStorage('cachedUser', loggedInUser);
      setFavorites(dbFavorites);

      // Merge guest cart with server cart
      if (guestCart.length > 0) {
        try {
          const dbCart = appUser.cart || [];
          const mergedCart = [...dbCart];

          for (const guestItem of guestCart) {
            const existing = mergedCart.find(
              item => item.id === guestItem.id &&
                item.selectedColor === guestItem.selectedColor &&
                item.selectedSize === guestItem.selectedSize
            );
            if (existing) {
              existing.quantity += guestItem.quantity;
            } else {
              mergedCart.push(guestItem);
            }
          }

          await usersAPI.updateCart(appUser.id, mergedCart);
          saveToLocalStorage('cart', mergedCart);
        } catch (err) {
          console.error('Failed to merge carts:', err);
        }
      }

      return loggedInUser;
    } catch (err) {
      console.error('Telegram login failed:', err);
      throw err;
    }
  }, []);

  // Logout — revert to guest
  const logout = useCallback(() => {
    // End the server-verified session too (httpOnly cookie)
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    removeFromLocalStorage('cachedUser');
    removeFromLocalStorage('cart');

    const guestUser = {
      id: 'guest-' + Date.now(),
      name: 'Mehmon',
      username: 'guest',
      isGuest: true,
      bonusPoints: 0,
      referralCode: null,
      referrals: 0,
      referredBy: null,
      role: 'customer'
    };

    setUser(guestUser);
    setFavorites(normalizeFavorites(loadFromLocalStorage('favorites', [])));
  }, []);

  const setReferredBy = useCallback(async (referralCode) => {
    const currentUser = userRef.current;
    if (!currentUser || currentUser.isGuest || currentUser.referredBy) return false;
    const profile = await usersAPI.updateSelf({ referredBy: referralCode });
    if (profile?.id !== currentUser.id || userRef.current?.id !== currentUser.id) return false;
    const referredBy = profile.referredBy ?? null;
    setUser(prev => prev?.id === profile.id ? { ...prev, referredBy } : prev);
    const cached = loadFromLocalStorage('cachedUser');
    if (cached?.id === profile.id) saveToLocalStorage('cachedUser', { ...cached, referredBy });
    return profile.referralAttached === true;
  }, []);

  const toggleFavorite = useCallback(async (productId) => {
    const normalizedId = normalizeId(productId);
    if (!normalizedId) return;

    setFavorites(prevFavorites => {
      const currentFavorites = normalizeFavorites(prevFavorites);
      const isFav = currentFavorites.includes(normalizedId);

      const updatedFavorites = isFav
        ? currentFavorites.filter(id => id !== normalizedId)
        : [...currentFavorites, normalizedId];

      // Sync to Supabase for logged-in users, localStorage for guests
      const currentUser = userRef.current;
      if (currentUser?.id && !currentUser.isGuest) {
        usersAPI.updateFavorites(currentUser.id, updatedFavorites)
          .catch(err => {
            console.error('Failed to sync favorites to Supabase:', err);
          });
      } else {
        saveToLocalStorage('favorites', updatedFavorites);
      }

      return updatedFavorites;
    });
  }, []);

  const favoritesSet = useMemo(() => new Set(normalizeFavorites(favorites)), [favorites]);

  const isFavorite = useCallback((productId) => {
    const normalizedId = normalizeId(productId);
    if (!normalizedId) return false;
    return favoritesSet.has(normalizedId);
  }, [favoritesSet]);

  const clearUserData = useCallback(() => {
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    removeFromLocalStorage('cachedUser');
    removeFromLocalStorage('favorites');
  }, []);

  const contextValue = {
    user,
    setUser,
    setReferredBy,
    favorites,
    toggleFavorite,
    isFavorite,
    loading,
    clearUserData,
    loginWithTelegram,
    logout
  };

  return (
    <UserContext.Provider value={contextValue}>
      {children}
    </UserContext.Provider>
  );
};
