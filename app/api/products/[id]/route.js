import { publicRead } from '../../../../src/lib/http/publicRead';
import { UUID_RE } from '../../../../src/lib/http/request';
import { readPublicProduct } from '../../../../src/lib/publicCatalog';

export const GET = publicRead('product', readPublicProduct, async ({ params }) => {
  const { id } = await params;
  return typeof id === 'string' && UUID_RE.test(id) ? id.toLowerCase() : null;
});
