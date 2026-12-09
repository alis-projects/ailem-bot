// The shop looks the same for customers and cashiers: header, cart, bottom
// menu, footer and the support chat button.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';

const nav = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));
vi.mock('../hooks/useAppNavigate', () => ({ useAppNavigate: () => vi.fn() }));
vi.mock('../components/layout/Header', () => ({ default: () => <div data-testid="header" /> }));
vi.mock('../components/layout/Footer', () => ({ default: () => <div data-testid="footer" /> }));
vi.mock('../components/layout/BottomNav', () => ({ default: () => <div data-testid="bottom-nav" /> }));
vi.mock('../components/common/TelegramChatButton', () => ({ default: () => <div data-testid="chat" /> }));

import { CatalogContext } from '../context/CatalogContext';
import { UserContext } from '../context/UserContext';
import ClientShopLayout from '../components/layout/ClientShopLayout';

function renderAs(role, path = '/') {
  nav.path = path;
  return render(
    <CatalogContext.Provider value={{ loading: false, error: null }}>
      <UserContext.Provider value={{ user: { id: 'u1', telegramId: 1, role } }}>
        <ClientShopLayout><div data-testid="page">page</div></ClientShopLayout>
      </UserContext.Provider>
    </CatalogContext.Provider>
  );
}

describe('shop layout does not depend on the role', () => {
  test.each(['customer', 'cashier', undefined])('role %s: header, bottom menu, footer, chat', (role) => {
    renderAs(role);
    for (const id of ['header', 'bottom-nav', 'footer', 'chat', 'page']) expect(screen.getByTestId(id)).toBeTruthy();
  });

  test('cashier on the cart page keeps the menu and the chat', () => {
    renderAs('cashier', '/cart');
    for (const id of ['header', 'bottom-nav', 'chat']) expect(screen.getByTestId(id)).toBeTruthy();
  });

  test('checkout hides only the bottom menu, the same for both roles', () => {
    for (const role of ['customer', 'cashier']) {
      const { unmount } = renderAs(role, '/checkout');
      expect(screen.queryByTestId('bottom-nav')).toBeNull();
      expect(screen.getByTestId('header')).toBeTruthy();
      unmount();
    }
  });
});
