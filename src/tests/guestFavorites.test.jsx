import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useContext } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { UserContext, UserProvider } from '../context/UserContext';

const mock = vi.hoisted(() => ({
  mergeGuestFavorites: vi.fn(),
  getSelf: vi.fn()
}));
vi.mock('../services/api', () => ({ usersAPI: mock }));

const account = { id: 'customer-a', telegramId: '42', favorites: ['saved'] };

beforeEach(() => {
  localStorage.setItem('favorites', JSON.stringify(['saved', 'new']));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ user: account }))));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

test('login clears the guest list only after the server confirms the merge', async () => {
  mock.mergeGuestFavorites.mockImplementation(async () => {
    expect(JSON.parse(localStorage.getItem('favorites'))).toEqual(['saved', 'new']);
    return { ...account, favorites: ['saved', 'new'] };
  });
  const { result } = renderHook(() => useContext(UserContext), { wrapper: UserProvider });
  await act(async () => { await result.current.loginWithTelegram({}); });
  expect(mock.mergeGuestFavorites).toHaveBeenCalledExactlyOnceWith('customer-a', ['saved', 'new']);
  expect(result.current.favorites).toEqual(['saved', 'new']);
  expect(localStorage.getItem('favorites')).toBeNull();
});

test('a failed merge keeps guest favorites for the next session restore', async () => {
  mock.mergeGuestFavorites.mockRejectedValueOnce(new Error('offline'));
  const first = renderHook(() => useContext(UserContext), { wrapper: UserProvider });
  await act(async () => { await first.result.current.loginWithTelegram({}); });
  expect(first.result.current.favorites).toEqual(['saved']);
  expect(JSON.parse(localStorage.getItem('favorites'))).toEqual(['saved', 'new']);
  first.unmount();

  mock.getSelf.mockResolvedValue(account);
  mock.mergeGuestFavorites.mockResolvedValue({ ...account, favorites: ['saved', 'new'] });
  const restored = renderHook(() => useContext(UserContext), { wrapper: UserProvider });
  await waitFor(() => expect(restored.result.current.loading).toBe(false));
  expect(restored.result.current.favorites).toEqual(['saved', 'new']);
  expect(localStorage.getItem('favorites')).toBeNull();
});
