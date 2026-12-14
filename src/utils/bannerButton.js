// Root-relative links point to screens supported by the app. Other links
// need an explicit HTTPS URL.
export function bannerButtonUrl(value) {
  const url = typeof value === 'string' ? value.trim() : '';
  if (!url) return '/shop';
  if (url.length > 2048 || /[\\\s]/.test(url) || [...url].some(c => c < ' ' || c === '\x7f')) return null;

  try {
    if (url.startsWith('/') && !url.startsWith('//')) {
      const { pathname } = new URL(url, 'https://www.ailem.uz');
      return pathname === '/' || pathname === '/shop' ||
        /^\/product\/[A-Za-z0-9_-]+\/?$/.test(pathname) ? url : null;
    }
    if (!/^https:\/\//i.test(url)) return null;
    const destination = new URL(url);
    return destination.hostname && !destination.username && !destination.password ? destination.href : null;
  } catch {
    return null;
  }
}
