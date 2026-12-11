import { publicRead } from '../../../../src/lib/http/publicRead';
import { readSettings } from '../../../../src/lib/storefrontData';

export const GET = publicRead('public-settings', readSettings);
