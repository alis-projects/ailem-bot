import { createContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { usersAPI } from '../services/api';
import { generateReferralCode, saveToLocalStorage, loadFromLocalStorage, removeFromLocalStorage } from '../utils/helpers';
import { beginAccountCart, endAccountCart, resumeAccountCart } from '../utils/cartStore';
import { clearSignedInMarker, readSignedInMarker } from '../utils/signedInMarker';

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

// isCurrent: is the account still the one this page is opening?
async function mergeGuestFavorites(account, isCurrent) {
  const saved = normalizeFavorites(account.favorites);
  const guest = normalizeFavorites(loadFromLocalStorage('favorites', [])).slice(0, 500);
  if (!guest.length) return saved;

  try {
    const merged = await usersAPI.mergeGuestFavorites(account.id, guest);
    if (merged?.id !== account.id || !isCurrent()) return saved;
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
  const showUser = (next) => {
    userRef.current = next;   // a change in another tab may come before the effect
    setUser(next);
  };
  // Number of the latest initializeUser() or logout() of this page
  const lastRun = useRef(0);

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
    const onPageShow = ({ persisted }) => { 
      if (!persisted) return;
      // Or left before the sign-in was finished: then this page finishes it
      if (readSignedInMarker()) initializeUser();
      else follow();
    };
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

  const openGuest = () => {
    showUser(newGuest());
    setFavorites(normalizeFavorites(loadFromLocalStorage('favorites', [])));
  };

  // The server has just signed somebody in: open their account here
  const finishSignIn = async (isCurrent) => {
    const self = await usersAPI.getSelf({ timeout: true });
    if (!isCurrent()) return false;
    if (!self) {
      // Nobody is signed in, so the customer shown before is not either. Their
      // unsaved cart changes wait in accountCart, which a guest does not see.
      removeFromLocalStorage('cachedUser');
      clearSignedInMarker();
      openGuest();
      return true;
    }
    const customer = toCustomer(self);
    const dbFavorites = await mergeGuestFavorites(self, isCurrent);
    if (!isCurrent()) return false;
    beginAccountCart(self.id, self.cart);
    showUser(customer);
    saveToLocalStorage('cachedUser', customer);
    setFavorites(dbFavorites);
    setJustSignedIn(true);
    clearSignedInMarker();
    return true;
  };

  // The customer this browser remembers, then their latest data from the server
  // (/api/me, session cookie): customers never read `users` directly
  const restoreCustomer = async (cachedUser, isCurrent) => {
    resumeAccountCart(cachedUser.id);
    showUser(cachedUser);

    let dbUser = null;
    try {
      dbUser = await usersAPI.getSelf();
    } catch (err) {
      console.error('Failed to refresh user data from Supabase:', err);
    }
    if (!isCurrent()) return false;
    if (dbUser?.id !== cachedUser.id) {
      // No answer or no row (e.g. deleted): the favorites kept here
      setFavorites(normalizeFavorites(loadFromLocalStorage('favorites', [])));
      return true;
    }

    const dbFavorites = await mergeGuestFavorites(dbUser, isCurrent);
    if (!isCurrent()) return false;
    setFavorites(dbFavorites);
    const updatedUser = {
      ...cachedUser,
      bonusPoints: dbUser.bonus_points ?? cachedUser.bonusPoints,
      referrals: dbUser.referrals ?? cachedUser.referrals,
      referredBy: dbUser.referred_by ?? null,
      totalOrders: dbUser.total_orders ?? cachedUser.totalOrders,
      phone: dbUser.phone || cachedUser.phone,
      role: dbUser.role || cachedUser.role
    };
    showUser(updatedUser);
    saveToLocalStorage('cachedUser', updatedUser);
    return true;
  };

  // Requests take time, and meanwhile a sign-in or sign-out, here or in another
  // tab, can change the customer. An answer is used only if nothing has changed
  // since the start (isCurrent); otherwise it is dropped and the page starts
  // again from what this browser holds now.
  // afterSignIn: another tab has finished the sign-in this page was opened after
  const initializeUser = async (afterSignIn = false) => {
    const run = ++lastRun.current;
    const marker = readSignedInMarker();
    const cachedUser = loadFromLocalStorage('cachedUser');
    const isCurrent = () => run === lastRun.current
      && readSignedInMarker() === marker
      && loadFromLocalStorage('cachedUser')?.id === cachedUser?.id;
    setLoading(true);

    let opened = true;
    try {
      if (marker) opened = await finishSignIn(isCurrent);
      else if (cachedUser?.telegramId) {
        opened = await restoreCustomer(cachedUser, isCurrent);
        if (opened && afterSignIn) setJustSignedIn(true);
      }
      else openGuest();
    } catch (err) {
      // The sign-in is not finished: a guest for now, the next page tries
      // again. The customer shown before may not be the one signed in.
      console.error('Failed to initialize user:', err);
      opened = isCurrent();
      if (opened) openGuest();
    }
    if (run !== lastRun.current) return;
    if (opened) setLoading(false);
    else await initializeUser(afterSignIn || Boolean(marker));
  };

  // Logout — revert to guest
  const logout = useCallback(() => {
    // End the server-verified session too (httpOnly cookie)
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    clearSignedInMarker();
    removeFromLocalStorage('cachedUser');
    endAccountCart();
    lastRun.current++;   // answers still on their way are for the customer who left
    openGuest();
    setLoading(false);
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
