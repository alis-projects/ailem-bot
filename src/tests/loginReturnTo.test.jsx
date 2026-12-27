import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import LoginRoute from '../../app/(shop)/login/page';
import { UserContext } from '../context/UserContext';

// The page after sign-in: telegramWebLogin.test.js and siteSignIn.test.jsx

const router = vi.hoisted(() => ({ push: vi.fn(), query: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(router.query)
}));

const open = (returnTo) => {
  router.query = returnTo === undefined ? '' : `returnTo=${returnTo}`;
  render(
    <UserContext.Provider value={{ user: null }}>
      <LoginRoute />
    </UserContext.Provider>
  );
};
const continueAsGuest = () => fireEvent.click(screen.getByText('Mehmon sifatida davom etish'));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const PRODUCT = '3f2b8c1e-9a4d-4f6b-8e21-5d7c9b0a1234';
const pages = [
  [undefined, '/'],
  ['', '/'],
  ['orderHistory', '/orders'],
  ['referrals', '/referrals'],
  [`product/${PRODUCT}`, `/product/${PRODUCT}`],
  ['product/42', '/product/42']
];
// As they stand in the address: the page gets them decoded once.
const refused = [
  '/example.com', '//example.com', '%2Fexample.com', '%2F%2Fexample.com', '%5Cexample.com', '/%5Cexample.com',
  'https://example.com', 'https:%2F%2Fexample.com', 'javascript:alert(1)', '%09/example.com', '%0A/example.com',
  'product//example.com', 'product/../../example.com', 'product/42/../../admin', 'product/42%3Fx=1', 'product/42%0A', 'product/',
  'admin', 'login', 'payment', 'shop', 'unknown', 'constructor', '__proto__', 'orderHistory/', ' orderHistory'
];

test.each(pages)('returnTo %s opens %s for a guest', (returnTo, href) => {
  open(returnTo);
  continueAsGuest();
  expect(router.push).toHaveBeenLastCalledWith(href);
});

test.each(refused)('returnTo %s opens the home page instead', (returnTo) => {
  open(returnTo);
  continueAsGuest();
  expect(router.push.mock.calls).toEqual([['/']]);
});

test('a refused address is not kept in the browser either', () => {
  open('/example.com');
  continueAsGuest();
  expect(JSON.parse(localStorage.getItem('currentPage'))).toBe('home');
});

test('the pages that ask for sign-in are all allowed to be returned to', async () => {
  const { readFileSync } = await import('node:fs');
  const { globSync } = await import('node:fs');
  const { loginReturnPage } = await import('../utils/navigation');
  const used = globSync('src/{components,hooks,context}/**/*.{js,jsx}')
    .flatMap(file => [...readFileSync(file, 'utf8').matchAll(/returnTo: ['"`]([^'"`]+)['"`]/g)].map(match => match[1]))
    .map(page => page.replace('${product.id}', PRODUCT));
  expect(used.length).toBeGreaterThan(2);
  for (const page of used) expect(loginReturnPage(page)).toBe(page);
});
