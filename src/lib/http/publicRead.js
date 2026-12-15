import { NextResponse } from 'next/server';
import { rateLimit } from '../rate-limit';
import { jsonError } from './response';

const NO_STORE = { 'Cache-Control': 'no-store' };

export function publicRead(route, read, getKey = () => '', { noStore = false } = {}) {
  return async (request, context) => {
    const key = await getKey(context);
    if (key === null) return jsonError('NOT_FOUND', 404, { headers: NO_STORE });

    try {
      // Shared mobile IPs can reuse cached data without consuming this limit.
      const allowLoad = () => rateLimit(request, { maxRequests: 120, windowMs: 60_000, bucket: route }).success;
      const result = await read(key, allowLoad);
      if (!result) return jsonError('RATE_LIMITED', 429, { headers: NO_STORE });
      if (result.body === null) return jsonError('NOT_FOUND', 404, { headers: NO_STORE });
      const { maxAge } = result;
      return NextResponse.json(result.body, {
        headers: noStore ? NO_STORE : { 'Cache-Control': `public, max-age=${maxAge}, s-maxage=${maxAge}` }
      });
    } catch (error) {
      console.error(`${route}: public read failed`, error?.code || error?.name);
      return jsonError('UNAVAILABLE', 503, { headers: NO_STORE });
    }
  };
}
