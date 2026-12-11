import { publicRead } from '../../../../src/lib/http/publicRead';
import { UUID_RE } from '../../../../src/lib/http/request';
import { readProduct } from '../../../../src/lib/storefrontData';

export const GET = publicRead('product', readProduct, async ({ params }) => {
  const { id } = await params;
  return typeof id === 'string' && UUID_RE.test(id) ? id.toLowerCase() : null;
});
