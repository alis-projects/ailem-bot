import { publicRead } from '../../../src/lib/http/publicRead';
import { readCatalog } from '../../../src/lib/storefrontData';

export const GET = publicRead('catalog', readCatalog);
