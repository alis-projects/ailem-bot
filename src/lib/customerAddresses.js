import { NextResponse } from 'next/server';
import { withCustomer } from './http/auth';
import { jsonError } from './http/response';
import { TASHKENT_DISTRICTS } from './orderRequest';
import { rateLimit } from './rate-limit';
import { localStagingEnabled } from './stagingDatabase';

const headers = { 'Cache-Control': 'no-store' };
export const ADDRESS_COLUMNS = 'id,label,address,district';
export const addressResponse = (body, status = 200) => NextResponse.json(body, { status, headers });
export const addressError = (code, status) => jsonError(code, status, { headers });

export function addressEndpoint(operation, handler) {
  const authenticated = withCustomer(handler, {
    noStore: true,
    onMissing: () => addressError('SESSION_REQUIRED', 401),
  });
  return async (request, context) => {
    if (!localStagingEnabled('AILEM_STAGING_ADDRESSES')) return addressError('NOT_FOUND', 404);
    const { success } = rateLimit(request, { maxRequests: 60, windowMs: 60_000, bucket: `me-addresses-${operation}` });
    if (!success) return addressError('RATE_LIMITED', 429);
    try {
      return await authenticated(request, context);
    } catch (error) {
      console.error(`me/addresses ${operation} failed`, error?.code || error?.name);
      return addressError('UNAVAILABLE', 503);
    }
  };
}

export async function readAddress(request) {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('content-type') || '')) return null;
  const body = await request.json().catch(() => null);
  const label = typeof body?.label === 'string' ? body.label.trim() : '';
  const address = typeof body?.address === 'string' ? body.address.trim() : '';
  const district = body?.district ?? null;
  if (!label || label.length > 60 || !address || address.length > 500) return null;
  if (district !== null && !TASHKENT_DISTRICTS.includes(district)) return null;
  return { id: body.id, fields: { label, address, district } };
}
