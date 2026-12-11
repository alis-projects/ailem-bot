import { publicRead } from '../../../../src/lib/http/publicRead';
import { readRates } from '../../../../src/lib/storefrontData';

export const GET = publicRead('delivery-rates', readRates);
