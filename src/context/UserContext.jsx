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

// changes: Map of product id -> true (add) / false (remove)
const applyChanges = (list, changes) => {
  const kept = normalizeFavorites(list).filter(id => changes.get(id) !== false);
  return normalizeFavorites([...kept, ...[...changes.keys()].filter(id => changes.get(id))]);
};
const readGuestFavorites = () => normalizeFavorites(loadFromLocalStorage('favorites', []));

// Which sign-in this browser is on: its note, or once a page has finished it,
// the note's value kept with the customer
const currentSignIn = () => readSignedInMarker() ?? loadFromLocalStorage('cachedUser')?.signIn ?? null;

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
  const guest = readGuestFavorites().slice(0, 500);
  if (!guest.length) return saved;

  try {
    const merged = await usersAPI.mergeGuestFavorites(account.id, guest);
    if (merged?.id !== account.id || !isCurrent()) return saved;
    const submitted = new Set(guest);
    const remaining = readGuestFavorites().filter(id => !submitted.has(id));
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
  const favoritesRef = useRef(favorites);
  const showFavorites = useCallback((next) => {
    favoritesRef.current = next;
    setFavorites(next);
  }, []);
  const showUser = (next) => {
    // The list of one customer is never shown, or used, for the next one
    if (userRef.current?.id !== next.id) showFavorites([]);
    userRef.current = next;   // a change in another tab may come before the effect
    setUser(next);
  };
  // Favorites clicked here and not confirmed by the server, and whose page they
  // were clicked on. undefined: nobody was known yet, then signIn says during
  // which sign-in, because another customer may sign in before the answer
  const unsaved = useRef({ customerId: undefined, signIn: null, changes: new Map() });
  const savingFavorites = useRef(false);
  // initializeUser() is at work: the list on the screen may not be the account's
  const opening = useRef(true);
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

  // Sends what was clicked, never the list on the screen
  const saveFavorites = useCallback(async () => {
    const { customerId, changes } = unsaved.current;
    if (opening.current || savingFavorites.current || !changes.size) return;
    savingFavorites.current = true;
    const sent = new Map(changes);
    let saved = null;
    try {
      saved = await usersAPI.changeFavorites(customerId, sent);
    } catch (err) {
      // Kept for the next click or the next opening of this customer
      console.error('Failed to sync favorites to Supabase:', err);
    }
    savingFavorites.current = false;
    // While the profile is being read, its answer may be older than this save:
    // then the changes stay and are sent again, which changes nothing.
    if (saved && !opening.current && unsaved.current.customerId === customerId) {
      for (const [id, wanted] of sent) if (changes.get(id) === wanted) changes.delete(id);
      showFavorites(applyChanges(saved, changes));
    }
    // clicked meanwhile, here or after a change of customer
    if (saved || unsaved.current.customerId !== customerId) saveFavorites();
  }, [showFavorites]);

  // list: the favorites kept for this customer. What was clicked before they
  // were known is theirs if the sign-in is still the same one; what was clicked
  // on somebody else's page is not.
  const openFavorites = (customerId, list) => {
    if (unsaved.current.customerId === undefined && unsaved.current.signIn === currentSignIn()) {
      unsaved.current = { ...unsaved.current, customerId, signIn: null };
    }
    if (unsaved.current.customerId !== customerId) unsaved.current = { customerId, signIn: null, changes: new Map() };
    showFavorites(applyChanges(list, unsaved.current.changes));
  };

  const openGuest = () => {
    showUser(newGuest());
    // Unsaved clicks of a customer, or of a sign-in that did not work out, are
    // dropped: the guest's list goes to whoever signs in here next
    unsaved.current = { customerId: null, signIn: null, changes: new Map() };
    showFavorites(readGuestFavorites());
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
    saveToLocalStorage('cachedUser', { ...customer, signIn: currentSignIn() });
    openFavorites(customer.id, dbFavorites);
    setJustSignedIn(true);
    clearSignedInMarker();
    return true;
  };

  // The customer this browser remembers, then their latest data from the server
  // (/api/me, session cookie): customers never read `users` directly
  const restoreCustomer = async (cachedUser, isCurrent) => {
    resumeAccountCart(cachedUser.id);
    showUser(cachedUser);
    openFavorites(cachedUser.id, favoritesRef.current);

    let dbUser = null;
    try {
      dbUser = await usersAPI.getSelf({ timeout: true });
    } catch (err) {
      console.error('Failed to refresh user data from Supabase:', err);
    }
    if (!isCurrent()) return false;
    if (dbUser?.id !== cachedUser.id) {
      // No answer or no row (e.g. deleted): the favorites kept here
      openFavorites(cachedUser.id, readGuestFavorites());
      return true;
    }

    const dbFavorites = await mergeGuestFavorites(dbUser, isCurrent);
    if (!isCurrent()) return false;
    openFavorites(cachedUser.id, dbFavorites);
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
    opening.current = true;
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
    if (!opened) {
      await initializeUser(afterSignIn || Boolean(marker));
      return;
    }
    opening.current = false;
    setLoading(false);
    saveFavorites();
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

  const toggleFavorite = useCallback((productId) => {
    const id = normalizeId(productId);
    if (!id) return;
    const change = new Map([[id, !favoritesRef.current.includes(id)]]);

    const customer = userRef.current;
    if (customer?.isGuest) {
      showFavorites(applyChanges(readGuestFavorites(), change));
      saveToLocalStorage('favorites', favoritesRef.current);
      return;
    }
    const signIn = customer ? null : currentSignIn();
    if (unsaved.current.customerId !== customer?.id || unsaved.current.signIn !== signIn) {
      const leftOver = !customer && !change.get(id);   // a heart of the sign-in before
      unsaved.current = { customerId: customer?.id, signIn, changes: new Map() };
      if (!customer) showFavorites([]);
      if (leftOver) return;
    }
    unsaved.current.changes.set(id, change.get(id));
    showFavorites(applyChanges(favoritesRef.current, change));
    saveFavorites();
  }, [saveFavorites, showFavorites]);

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
