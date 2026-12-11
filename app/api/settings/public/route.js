import { publicRead } from '../../../../src/lib/http/publicRead';
import { readPublicSettings } from '../../../../src/lib/publicStorefront';

export const GET = publicRead('public-settings', readPublicSettings);
