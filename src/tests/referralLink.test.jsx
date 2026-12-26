import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import GlobalEffects from '../components/GlobalEffects';
import { UserContext } from '../context/UserContext';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn() },
  toast: { success: vi.fn() },
  params: new URLSearchParams()
}));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ clearPaidOrder: vi.fn() }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.params
}));
vi.mock('../context/ToastContext', () => ({ useToast: () => mocks.toast }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.clearAllMocks();
});

test('retains a guest invitation on navigation and sends it once after login', async () => {
  mocks.params = new URLSearchParams('ref=FRIEND&sort=new');
  window.history.replaceState({ nextState: true }, '', '/shop?ref=FRIEND&sort=new#item');
  const attach = vi.fn().mockResolvedValue(true);
  const page = (user) => (
    <UserContext.Provider value={{ user, loading: false, setReferredBy: attach }}>
      <GlobalEffects />
    </UserContext.Provider>
  );
  const view = render(page({ isGuest: true }));
  expect(attach).not.toHaveBeenCalled();
  expect(location.href).toContain('/shop?sort=new#item');
  expect(window.history.state).toEqual({ nextState: true });

  mocks.params = new URLSearchParams();
  view.rerender(page({ isGuest: true }));
  view.rerender(page({ id: 'signed-in' }));
  await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledTimes(1));
  expect(attach).toHaveBeenCalledExactlyOnceWith('FRIEND');
  expect(localStorage.getItem('pendingReferral')).toBeNull();
});
