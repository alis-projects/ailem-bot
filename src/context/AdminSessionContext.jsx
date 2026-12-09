import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { CatalogContext } from './CatalogContext';

const CHECK_TIMEOUT_MS = 5000;
const SIGN_IN_ERROR = "Kirib bo'lmadi. Qayta urinib ko'ring.";

export const AdminSessionContext = createContext();

export function AdminSessionProvider({ children }) {
  const { loadCatalog } = useContext(CatalogContext);
  const [session, setSession] = useState({ userId: undefined, ready: false, admin: null });
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState('');
  const currentUserId = useRef(undefined);
  const catalogAdminId = useRef(undefined);

  useEffect(() => {
    // INITIAL_SESSION covers both a saved session and a signed-out browser.
    // The auth callback publishes identity only; do not call Supabase APIs
    // inside it, where the SDK may still hold its auth lock.
    const updateUser = (userId) => {
      if (userId === currentUserId.current) return;
      currentUserId.current = userId;
      setSession({ userId, ready: userId === null, admin: null });
    };
    const fallback = setTimeout(() => updateUser(null), CHECK_TIMEOUT_MS);
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event !== 'INITIAL_SESSION' && event !== 'SIGNED_IN' && event !== 'SIGNED_OUT') return;
      clearTimeout(fallback);
      updateUser(event === 'SIGNED_OUT' ? null : (nextSession?.user?.id ?? null));
    });

    return () => {
      clearTimeout(fallback);
      data?.subscription?.unsubscribe();
    };
  }, []);

  const { userId, ready, admin } = session;
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
    let cancelled = false;

    async function verifyAdmin() {
      let row;
      let failure;
      try {
        const { data, error } = await supabase.from('admin_users')
          .select('*').eq('user_id', userId).abortSignal(controller.signal).maybeSingle();
        row = data;
        failure = error;
      } catch (err) {
        failure = err;
      } finally {
        clearTimeout(timeout);
      }

      if (cancelled || currentUserId.current !== userId) return;
      if (row && !failure) {
        setError('');
        setSession({ userId, ready: true, admin: row });
        return;
      }

      setError(failure ? SIGN_IN_ERROR : 'Bu hisob administrator emas');
      setSession({ userId, ready: true, admin: null });
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.error('Failed to end an unverified admin session:', err);
      }
    }

    verifyAdmin();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [userId]);

  const adminId = admin ? userId : null;
  useEffect(() => {
    if (!ready) return;
    const previousId = catalogAdminId.current;
    catalogAdminId.current = adminId;
    // The initial catalog already uses the restored Supabase session. Reload
    // only when the verified admin changes, including signing out to public.
    if (previousId !== undefined && previousId !== adminId) loadCatalog();
  }, [adminId, ready, loadCatalog]);

  const signIn = useCallback(async (email, password) => {
    setSigningIn(true);
    setError('');
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
    } catch (err) {
      setError(/invalid login credentials/i.test(err?.message || '') ? "Email yoki parol noto'g'ri" : SIGN_IN_ERROR);
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setError('');
      return true;
    } catch (err) {
      console.error('Admin logout error:', err);
      return false;
    }
  }, []);

  const value = useMemo(() => ({ admin, adminId, ready, signingIn, error, signIn, signOut }),
    [admin, adminId, ready, signingIn, error, signIn, signOut]);
  return <AdminSessionContext.Provider value={value}>{children}</AdminSessionContext.Provider>;
}
