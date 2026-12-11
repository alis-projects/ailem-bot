import { publicRead } from '../../../src/lib/http/publicRead';
import { readPublicCatalog } from '../../../src/lib/publicCatalog';

export const GET = publicRead('catalog', readPublicCatalog);
