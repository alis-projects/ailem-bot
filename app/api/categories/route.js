import { publicRead } from '../../../src/lib/http/publicRead';
import { readCategories } from '../../../src/lib/storefrontData';

export const GET = publicRead('categories', readCategories);
