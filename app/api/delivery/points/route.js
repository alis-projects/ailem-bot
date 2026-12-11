import { publicRead } from '../../../../src/lib/http/publicRead';
import { readPoints } from '../../../../src/lib/storefrontData';

export const GET = publicRead('delivery-points', readPoints);
