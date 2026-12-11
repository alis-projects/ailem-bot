import { publicRead } from '../../../src/lib/http/publicRead';
import { readPublicCategories } from '../../../src/lib/publicCatalog';

export const GET = publicRead('categories', readPublicCategories);
