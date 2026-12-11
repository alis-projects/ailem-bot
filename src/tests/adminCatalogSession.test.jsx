// The catalog depends on the session (hidden products only for admins), so
// AdminProvider reloads it when an admin signs in or out — once per user
// change, not on every repeated SIGNED_IN / token refresh.
import React, { useContext } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  listener: null,
  session: null,
  getAll: vi.fn(),
  membership: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('../lib/supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: (_field, id) => ({
      abortSignal: () => ({ maybeSingle: () => m.membership(id) }),
    }) }) }),
    auth: {
      signInWithPassword: m.signIn,
      signOut: m.signOut,
      onAuthStateChange: (cb) => {
        m.listener = cb;
        Promise.resolve().then(() => cb('INITIAL_SESSION', m.session));
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    }
  }
}));
vi.mock('../services/api', async (importOriginal) => ({
  ...Object.fromEntries(['categoriesAPI', 'productsAPI', 'reviewsAPI', 'storageAPI'].map(k => [k, {}])),
  essentialDataAPI: { getAll: m.getAll },
  ordersAPI: { getAll: vi.fn().mockResolvedValue([]) },
  usersAPI: { getAll: vi.fn().mockResolvedValue([]) },
  isDefinitiveError: (await importOriginal()).isDefinitiveError
}));
vi.mock('../components/pages/DesktopAdminPanel', () => ({
  default: ({ onLogout }) => (
    <>
      <h1>Verified admin panel</h1>
      <button onClick={onLogout}>Chiqish</button>
    </>
  )
}));

import AdminGate from '../components/admin/AdminGate';
import AdminLayout from '../../app/admin/layout';
import { AdminContext } from '../context/AdminContext';
import { AdminSessionContext, AdminSessionProvider } from '../context/AdminSessionContext';
import { CatalogContext, CatalogProvider } from '../context/CatalogContext';
import { ToastProvider } from '../context/ToastContext';
import { ordersAPI, usersAPI } from '../services/api';

function AdminHarness({ children }) {
  return <CatalogProvider><AdminSessionProvider><AdminLayout>{children}</AdminLayout></AdminSessionProvider></CatalogProvider>;
}

let latest;
let adminSession;
function Probe() {
  latest = useContext(AdminContext);
  adminSession = useContext(AdminSessionContext);
  return null;
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  m.session = null;
  m.membership.mockReset().mockImplementation(async (id) => ({ data: { user_id: id }, error: null }));
  m.signIn.mockReset().mockImplementation(async () => {
    m.listener('SIGNED_IN', { user: { id: 'admin-1' } });
    return { error: null };
  });
  m.signOut.mockReset().mockImplementation(async () => {
    m.listener('SIGNED_OUT', null);
    return { error: null };
  });
  ordersAPI.getAll.mockReset().mockResolvedValue([]);
  usersAPI.getAll.mockReset().mockResolvedValue([]);
});

test('the catalog works independently and refreshes without loading customer data or resetting its loading state', async () => {
  let catalog;
  function CatalogProbe() { catalog = useContext(CatalogContext); return null; }

  m.getAll.mockReset().mockResolvedValueOnce({ products: [{ id: 'p' }], categories: [], reviews: [{ id: 'r' }] });
  render(<CatalogProvider><CatalogProbe /></CatalogProvider>);
  await waitFor(() => expect(catalog.loading).toBe(false));
  expect(catalog.products).toEqual([{ id: 'p' }]);
  expect(m.getAll).toHaveBeenCalledWith({ lightweight: true });

  let resolveRefresh;
  m.getAll.mockReturnValueOnce(new Promise(resolve => { resolveRefresh = resolve; }));
  const refreshed = catalog.refreshCatalog();
  expect(catalog.loading).toBe(false);
  await act(async () => {
    resolveRefresh({ products: [{ id: 'p', stock: 5 }], categories: [], reviews: [] });
    await refreshed;
  });
  expect(m.getAll).toHaveBeenCalledWith({ lightweight: false });
  expect(catalog.products).toEqual([{ id: 'p', stock: 5 }]);
  expect(catalog.reviews).toEqual([{ id: 'r' }]);
  expect(ordersAPI.getAll).not.toHaveBeenCalled();
  expect(usersAPI.getAll).not.toHaveBeenCalled();
});

test('a slow lightweight response cannot replace a newer full catalog', async () => {
  const initial = deferred();
  const full = { products: [{ id: 'p', description: 'Full description' }], categories: [], reviews: [{ id: 'new' }] };
  m.getAll.mockReset().mockReturnValueOnce(initial.promise).mockResolvedValueOnce(full);
  let catalog;
  function CatalogProbe() { catalog = useContext(CatalogContext); return null; }
  render(<CatalogProvider><CatalogProbe /></CatalogProvider>);
  expect(m.getAll).toHaveBeenCalledWith({ lightweight: true });

  await act(async () => { await catalog.loadCatalog({ lightweight: false }); });
  expect(catalog.products).toEqual(full.products);
  await act(async () => { initial.resolve({ products: [{ id: 'p' }], categories: [], reviews: [{ id: 'old' }] }); });
  expect(catalog.products).toEqual(full.products);
  expect(catalog.reviews).toEqual(full.reviews);
  expect(catalog.loading).toBe(false);
});

test('the global catalog and auth providers do not fetch private lists even for a saved admin', async () => {
  m.session = { user: { id: 'admin-2' } };
  m.getAll.mockReset().mockResolvedValue({ products: [], categories: [], reviews: [] });
  render(<CatalogProvider><AdminSessionProvider><Probe /></AdminSessionProvider></CatalogProvider>);
  await waitFor(() => expect(adminSession.admin).toEqual({ user_id: 'admin-2' }));
  expect(latest).toBeUndefined();
  expect(ordersAPI.getAll).not.toHaveBeenCalled();
  expect(usersAPI.getAll).not.toHaveBeenCalled();
});

describe('Admin layout catalog and the admin session', () => {
  test('sign-in reloads the catalog (hidden products appear), sign-out reloads it again (they disappear)', async () => {
    const publicCatalog = { products: [{ id: 'a', visible: true }], categories: [], reviews: [] };
    const adminCatalog = { products: [{ id: 'a', visible: true }, { id: 'h', visible: false }], categories: [], reviews: [] };
    m.getAll.mockReset().mockResolvedValue(publicCatalog);
    render(<ToastProvider><AdminHarness><Probe /><AdminGate /></AdminHarness></ToastProvider>);
    const email = await screen.findByLabelText('Email');
    expect(latest.products.map(p => p.id)).toEqual(['a']);
    expect(m.getAll).toHaveBeenCalledTimes(1);

    m.getAll.mockResolvedValue(adminCatalog);
    fireEvent.change(email, { target: { value: ' admin@example.test ' } });
    fireEvent.change(screen.getByLabelText('Parol'), { target: { value: 'synthetic-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kirish' }));
    expect(await screen.findByRole('heading', { name: 'Verified admin panel' })).toBeInTheDocument();
    await waitFor(() => expect(latest.products.map(p => p.id)).toEqual(['a', 'h']));
    expect(m.getAll).toHaveBeenCalledTimes(2);
    expect(adminSession.admin).toEqual({ user_id: 'admin-1' });
    expect(m.signIn).toHaveBeenCalledWith({ email: 'admin@example.test', password: 'synthetic-password' });
    expect(m.membership).toHaveBeenCalledTimes(1);

    // the same user again (tab refocus / token refresh): no extra catalog load
    await act(async () => { m.listener('SIGNED_IN', { user: { id: 'admin-1' } }); });
    expect(m.getAll).toHaveBeenCalledTimes(2);
    expect(m.membership).toHaveBeenCalledTimes(1);

    m.getAll.mockResolvedValue(publicCatalog);
    fireEvent.click(screen.getByRole('button', { name: 'Chiqish' }));
    expect(await screen.findByLabelText('Email')).toHaveValue('');
    expect(screen.getByLabelText('Parol')).toHaveValue('');
    await waitFor(() => expect(latest.products.map(p => p.id)).toEqual(['a']));
    expect(adminSession.admin).toBeNull();
    expect(m.getAll).toHaveBeenCalledTimes(3);
  });

  test('an already signed-in admin (restored session) is not reloaded again by the first SIGNED_IN', async () => {
    m.session = { user: { id: 'admin-2' } };
    m.getAll.mockReset().mockResolvedValue({ products: [], categories: [], reviews: [] });
    render(<AdminHarness><Probe /></AdminHarness>);
    await waitFor(() => expect(adminSession.admin).toEqual({ user_id: 'admin-2' }));
    await act(async () => { m.listener('SIGNED_IN', { user: { id: 'admin-2' } }); });
    expect(m.getAll).toHaveBeenCalledTimes(1);
    expect(ordersAPI.getAll).toHaveBeenCalledTimes(1);
  });

  test('a Supabase session without admin membership cannot load orders or users', async () => {
    m.membership.mockResolvedValue({ data: null, error: null });
    m.getAll.mockReset().mockResolvedValue({ products: [], categories: [], reviews: [] });
    render(<AdminHarness><Probe /></AdminHarness>);
    await waitFor(() => expect(adminSession.ready).toBe(true));
    await act(async () => { await adminSession.signIn('buyer@example.test', 'synthetic-password'); });
    await waitFor(() => expect(m.signOut).toHaveBeenCalledOnce());
    expect(adminSession.admin).toBeNull();
    expect(adminSession.error).toBe('Bu hisob administrator emas');
    expect(ordersAPI.getAll).not.toHaveBeenCalled();
    expect(usersAPI.getAll).not.toHaveBeenCalled();
  });

  test('a network failure keeps the saved session and the retry button verifies it again', async () => {
    m.session = { user: { id: 'admin-2' } };
    m.getAll.mockReset().mockResolvedValue({ products: [], categories: [], reviews: [] });
    m.membership.mockResolvedValueOnce({ data: null, error: new Error('network unreachable') });
    render(<ToastProvider><AdminHarness><AdminGate /></AdminHarness></ToastProvider>);

    const retry = await screen.findByRole('button', { name: 'Qayta urinish' });
    expect(screen.getByRole('alert')).toHaveTextContent("Administrator huquqlarini tekshirib bo'lmadi.");
    expect(screen.queryByLabelText('Parol')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Verified admin panel' })).not.toBeInTheDocument();
    expect(ordersAPI.getAll).not.toHaveBeenCalled();
    expect(usersAPI.getAll).not.toHaveBeenCalled();

    fireEvent.click(retry);
    expect(await screen.findByRole('heading', { name: 'Verified admin panel' })).toBeInTheDocument();
    expect(m.membership.mock.calls).toEqual([['admin-2'], ['admin-2']]);
    expect(m.signOut).not.toHaveBeenCalled();
    expect(m.signIn).not.toHaveBeenCalled();
  });

  test('the verification error screen lets an admin sign out and reloads the public catalog', async () => {
    m.session = { user: { id: 'admin-2' } };
    m.getAll.mockReset()
      .mockResolvedValueOnce({ products: [{ id: 'hidden', visible: false }], categories: [], reviews: [] })
      .mockResolvedValueOnce({ products: [], categories: [], reviews: [] });
    m.membership.mockResolvedValueOnce({ data: null, error: new Error('network unreachable') });
    render(<ToastProvider><AdminHarness><Probe /><AdminGate /></AdminHarness></ToastProvider>);

    fireEvent.click(await screen.findByRole('button', { name: 'Chiqish' }));
    expect(await screen.findByRole('heading', { name: 'Admin panelga kirish' })).toBeInTheDocument();
    await waitFor(() => expect(latest.products).toEqual([]));
    expect(m.getAll).toHaveBeenCalledTimes(2);
    expect(m.signOut).toHaveBeenCalledOnce();
  });

  test('a stalled check times out even when the request does not settle, and its late answer is ignored', async () => {
    vi.useFakeTimers();
    try {
      m.session = { user: { id: 'admin-2' } };
      m.getAll.mockReset().mockResolvedValue({ products: [], categories: [], reviews: [] });
      let resolveStalled;
      m.membership.mockReturnValueOnce(new Promise(resolve => { resolveStalled = resolve; }));
      await act(async () => { render(<AdminHarness><Probe /></AdminHarness>); });
      expect(adminSession.verificationFailed).toBe(false);
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(adminSession.verificationFailed).toBe(true);

      await act(async () => { adminSession.retryVerification(); });
      expect(adminSession.admin).toEqual({ user_id: 'admin-2' });
      await act(async () => { resolveStalled({ data: null, error: null }); });
      expect(adminSession.admin).toEqual({ user_id: 'admin-2' });
      expect(m.signOut).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('a pending order or user response is discarded after the administrator signs out', async () => {
    m.session = { user: { id: 'admin-2' } };
    m.getAll.mockReset().mockResolvedValue({ products: [], categories: [], reviews: [] });
    let resolveOrders;
    let resolveUsers;
    ordersAPI.getAll.mockReturnValue(new Promise(resolve => { resolveOrders = resolve; }));
    usersAPI.getAll.mockReturnValue(new Promise(resolve => { resolveUsers = resolve; }));
    render(<AdminHarness><Probe /></AdminHarness>);
    await waitFor(() => expect(ordersAPI.getAll).toHaveBeenCalledOnce());
    await act(async () => { m.listener('SIGNED_OUT', null); });
    await act(async () => {
      resolveOrders([{ id: 'admin-order' }]);
      resolveUsers([{ id: 'admin-user' }]);
    });
    expect(latest.orders).toEqual([]);
    expect(latest.users).toEqual([]);
  });

  test('a slower admin data load cannot clear or replace the results of a newer load', async () => {
    m.session = { user: { id: 'admin-2' } };
    m.getAll.mockReset().mockResolvedValue({ products: [], categories: [], reviews: [] });
    const olderOrders = deferred();
    const newerOrders = deferred();
    const olderUsers = deferred();
    const newerUsers = deferred();
    ordersAPI.getAll.mockReturnValueOnce(olderOrders.promise).mockReturnValueOnce(newerOrders.promise);
    usersAPI.getAll.mockReturnValueOnce(olderUsers.promise).mockReturnValueOnce(newerUsers.promise);
    render(<AdminHarness><Probe /></AdminHarness>);
    await waitFor(() => expect(ordersAPI.getAll).toHaveBeenCalledOnce());
    act(() => { latest.reloadAdminData(); });

    await act(async () => {
      olderOrders.resolve([{ id: 'old-order' }]);
      olderUsers.resolve([{ id: 'old-user' }]);
    });
    expect(latest.adminLoading).toBe(true);
    expect(latest.orders).toEqual([]);
    expect(latest.users).toEqual([]);

    await act(async () => {
      newerOrders.resolve([{ id: 'new-order' }]);
      newerUsers.resolve([{ id: 'new-user' }]);
    });
    expect(latest.orders).toEqual([{ id: 'new-order' }]);
    expect(latest.users).toEqual([{ id: 'new-user' }]);
    expect(latest.adminLoading).toBe(false);
  });
});
