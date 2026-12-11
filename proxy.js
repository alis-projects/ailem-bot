import { NextResponse } from 'next/server';
import { UUID_RE } from './src/lib/http/request';
import { readProductVisibility } from './src/lib/storefrontData';

const CANONICAL_HOST = 'www.ailem.uz';
const PRODUCT_PATH = /^\/product\/([^/]+)\/?$/;
// The same public product reader supplies page metadata and the API.
async function productIsPublic(id) {
  let decoded;
  try {
    decoded = decodeURIComponent(id);
  } catch {
    return false;
  }
  if (!UUID_RE.test(decoded)) return false;
  try {
    return await readProductVisibility(decoded.toLowerCase(), AbortSignal.timeout(2500));
  } catch {
    return null;
  }
}

export async function proxy(request) {
  const { nextUrl } = request;
  const host = (request.headers.get('host') || '').toLowerCase();

  // Canonicalize the bare apex (ailem.uz) → www.ailem.uz.
  // The site is served on BOTH hosts, but the Telegram Login Widget only accepts
  // ONE domain registered in BotFather (www.ailem.uz) — so a visitor on the apex
  // host gets "Bot domain invalid". Forcing a single host keeps the widget domain
  // consistent. /api is excluded so payment/Telegram webhooks are never redirected
  // (a redirect would drop the POST body).
  if (host === 'ailem.uz' && !nextUrl.pathname.startsWith('/api')) {
    const url = nextUrl.clone();
    url.protocol = 'https:';
    url.host = CANONICAL_HOST;
    url.port = '';
    return NextResponse.redirect(url, 308);
  }

  // Redirect ?admin=true to /admin
  if (nextUrl.searchParams.get('admin') === 'true') {
    const url = nextUrl.clone();
    url.pathname = '/admin';
    url.searchParams.delete('admin');
    return NextResponse.redirect(url);
  }

  // Product page of a missing or hidden product: real HTTP 404 for customers.
  // (The shop layout streams inside <Suspense>, so notFound() in the page can
  // only render the "not found" UI, not change the status.) Rewriting to a
  // path with no route makes Next answer 404 with app/not-found.jsx.
  const productMatch = nextUrl.pathname.match(PRODUCT_PATH);
  if (productMatch && (await productIsPublic(productMatch[1])) === false) {
    const url = nextUrl.clone();
    url.pathname = '/_product-not-found';
    url.search = '';
    return NextResponse.rewrite(url);
  }

  return NextResponse.next();
}

export const config = {
  // Run on all page routes so canonicalization covers /login etc.
  // Exclude API (webhooks), Next internals, and static asset files.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)'],
};
