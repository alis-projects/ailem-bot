import { publicRead } from '../../../../src/lib/http/publicRead';
import { readPublicPoints } from '../../../../src/lib/publicStorefront';

export const GET = publicRead('delivery-points', readPublicPoints);
