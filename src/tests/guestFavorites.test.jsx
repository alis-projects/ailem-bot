import { cleanup, renderHook, waitFor } from '@testing-library/react';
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
  mock.getSelf.mockResolvedValue(account);
  document.cookie = 'ailem_signed_in=1; path=/';   // back from Telegram
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

test('login clears the guest list only after the server confirms the merge', async () => {
  mock.mergeGuestFavorites.mockImplementation(async () => {
    expect(JSON.parse(localStorage.getItem('favorites'))).toEqual(['saved', 'new']);
    return { ...account, favorites: ['saved', 'new'] };
  });
  const { result } = renderHook(() => useContext(UserContext), { wrapper: UserProvider });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(mock.mergeGuestFavorites).toHaveBeenCalledExactlyOnceWith('customer-a', ['saved', 'new']);
  expect(result.current.favorites).toEqual(['saved', 'new']);
  expect(localStorage.getItem('favorites')).toBeNull();
});

test('a failed merge keeps guest favorites for the next session restore', async () => {
  mock.mergeGuestFavorites.mockRejectedValueOnce(new Error('offline'));
  const first = renderHook(() => useContext(UserContext), { wrapper: UserProvider });
  await waitFor(() => expect(first.result.current.loading).toBe(false));
  expect(first.result.current.favorites).toEqual(['saved']);
  expect(JSON.parse(localStorage.getItem('favorites'))).toEqual(['saved', 'new']);
  first.unmount();

  mock.mergeGuestFavorites.mockResolvedValue({ ...account, favorites: ['saved', 'new'] });
  const restored = renderHook(() => useContext(UserContext), { wrapper: UserProvider });
  await waitFor(() => expect(restored.result.current.loading).toBe(false));
  expect(restored.result.current.favorites).toEqual(['saved', 'new']);
  expect(localStorage.getItem('favorites')).toBeNull();
});
