import { publicRead } from '../../../../src/lib/http/publicRead';
import { readPublicRates } from '../../../../src/lib/publicStorefront';

export const GET = publicRead('delivery-rates', readPublicRates);
