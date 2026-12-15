import { publicRead } from '../../../../src/lib/http/publicRead';
import { UUID_RE } from '../../../../src/lib/http/request';
import { readProduct, readProductPage } from '../../../../src/lib/storefrontData';
import { stagingStockAlertsEnabled } from '../../../../src/lib/stagingStockAlerts';

async function productKey({ params }) {
  const { id } = await params;
  return typeof id === 'string' && UUID_RE.test(id) ? id.toLowerCase() : null;
}

const cachedProduct = publicRead('product', readProduct, productKey);
const freshProduct = publicRead('product', async (id, allowLoad) =>
  allowLoad() ? { body: await readProductPage(id), maxAge: 0 } : null,
productKey, { noStore: true });

export function GET(request, context) {
  const fresh = stagingStockAlertsEnabled() && new URL(request.url).searchParams.get('stockAlert') === '1';
  return (fresh ? freshProduct : cachedProduct)(request, context);
}
