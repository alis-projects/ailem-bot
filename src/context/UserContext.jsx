import { createContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { usersAPI } from '../services/api';
import { generateReferralCode, saveToLocalStorage, loadFromLocalStorage, removeFromLocalStorage } from '../utils/helpers';
import { beginAccountCart, endAccountCart, resumeAccountCart } from '../utils/cartStore';
import { clearSignedInMarker, hasSignedInMarker } from '../utils/signedInMarker';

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

const newGuest = () => ({
  id: 'guest-' + Date.now(),
  name: 'Mehmon',
  username: 'guest',
  isGuest: true,
  bonusPoints: 0,
  referralCode: null,
  referrals: 0,
  referredBy: null,
  role: 'customer'
});

// What the page keeps of the customer's own row (/api/me)
const toCustomer = (self) => ({
  id: self.id,
  telegramId: self.telegramId,
  name: self.name,
  username: self.username,
  phone: self.phone || '',
  photoUrl: self.photoUrl || '',
  bonusPoints: self.bonusPoints || 0,
  referralCode: self.referralCode,
  referrals: self.referrals || 0,
  referredBy: self.referredBy ?? null,
  totalOrders: self.totalOrders || 0,
  role: self.role || 'customer',
  isGuest: false
});

async function mergeGuestFavorites(account) {
  const saved = normalizeFavorites(account.favorites);
  const guest = normalizeFavorites(loadFromLocalStorage('favorites', [])).slice(0, 500);
  if (!guest.length) return saved;

  try {
    const merged = await usersAPI.mergeGuestFavorites(account.id, guest);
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
  // A sign-in was finished when this page opened
  const [justSignedIn, setJustSignedIn] = useState(false);

  // Use ref to avoid recreating callbacks when user changes
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Initialize user — check for cached session or default to guest
  useEffect(() => {
    initializeUser();
  }, []);

  // Another tab signed in, out or changed the customer: follow it. So does a
  // page kept for the Back button: sign-in leaves for Telegram and comes back
  // to a new page.
  useEffect(() => {
    const follow = () => {
      const current = userRef.current;
      const signedIn = loadFromLocalStorage('cachedUser')?.id ?? null;
      if (current && signedIn !== (current.isGuest ? null : current.id)) initializeUser();
    };
    const onStorage = ({ key }) => { if (key === 'cachedUser') follow(); };
    const onPageShow = ({ persisted }) => { if (persisted) follow(); };
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  // Save favorites to localStorage only for guest users
  useEffect(() => {
    if (user?.isGuest) {
      saveToLocalStorage('favorites', favorites);
    }
  }, [favorites, user?.isGuest]);

  // The server has just signed somebody in: open their account here. Returns
  // false if there is no session after all.
  const finishSignIn = async () => {
    const self = await usersAPI.getSelf({ timeout: true });
    if (!self) {
      clearSignedInMarker();
      return false;
    }
    const customer = toCustomer(self);
    const dbFavorites = await mergeGuestFavorites(self);
    beginAccountCart(self.id, self.cart);
    setUser(customer);
    saveToLocalStorage('cachedUser', customer);
    setFavorites(dbFavorites);
    setJustSignedIn(true);
    clearSignedInMarker();
    return true;
  };

  const initializeUser = async () => {
    try {
      setLoading(true);

      // If this fails, the page opens for a guest (below) and the next one
      // tries again. The customer shown before may not be the one signed in.
      if (hasSignedInMarker() && await finishSignIn()) return;

      // Check for cached logged-in user
      const cachedUser = loadFromLocalStorage('cachedUser');
      if (cachedUser && cachedUser.telegramId) {
        console.log('🔵 Restoring cached user session:', cachedUser.name);
        resumeAccountCart(cachedUser.id);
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
      const guestUser = newGuest();

      setUser(guestUser);

      // Load guest favorites from localStorage
      const guestFavorites = normalizeFavorites(loadFromLocalStorage('favorites', []));
      setFavorites(guestFavorites);

    } catch (err) {
      console.error('Failed to initialize user:', err);
      // Fallback to guest user
      const guestUser = newGuest();
      setUser(guestUser);
      const guestFavorites = normalizeFavorites(loadFromLocalStorage('favorites', []));
      setFavorites(guestFavorites);
    } finally {
      setLoading(false);
    }
  };

  // Logout — revert to guest
  const logout = useCallback(() => {
    // End the server-verified session too (httpOnly cookie)
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    clearSignedInMarker();
    removeFromLocalStorage('cachedUser');
    endAccountCart();

    const guestUser = newGuest();

    setUser(guestUser);
    setFavorites(normalizeFavorites(loadFromLocalStorage('favorites', [])));
  }, []);

  const setReferredBy = useCallback(async (referralCode) => {
    const currentUser = userRef.current;
    if (!currentUser || currentUser.isGuest || currentUser.referredBy) return false;
    const profile = await usersAPI.updateSelf({ referredBy: referralCode }, { customerId: currentUser.id });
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
    clearSignedInMarker();
    removeFromLocalStorage('cachedUser');
    removeFromLocalStorage('favorites');
    endAccountCart();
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
    justSignedIn,
    logout
  };

  return (
    <UserContext.Provider value={contextValue}>
      {children}
    </UserContext.Provider>
  );
};
