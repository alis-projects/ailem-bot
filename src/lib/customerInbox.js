import { NextResponse } from 'next/server';
import { withAdmin, withCustomer } from './http/auth';
import { rateLimit } from './rate-limit';
import { localStagingEnabled } from './stagingDatabase';

export function inboxJson(body, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function inboxEndpoint(bucket, handler, { admin = false, limit = 60, requiresInbox = true } = {}) {
  const limited = (request, context) => {
    const { success } = rateLimit(request, {
      bucket, maxRequests: limit, windowMs: 60_000, subject: context.admin?.userId ?? context.customer?.id
    });
    return success ? handler(request, context) : inboxJson({ error: 'RATE_LIMITED' }, 429);
  };
  const route = admin
    ? withAdmin(limited, { onDenied: status => inboxJson({ error: 'ADMIN_REQUIRED' }, status) })
    : withCustomer(limited, { noStore: true, onMissing: () => inboxJson({ error: 'SESSION_REQUIRED' }, 401) });
  return async request => {
    if (requiresInbox && !localStagingEnabled('AILEM_STAGING_INBOX')) {
      return inboxJson({ error: 'NOT_FOUND' }, 404);
    }
    const { success } = rateLimit(request, { bucket, maxRequests: 1500, windowMs: 60_000 });
    if (!success) return inboxJson({ error: 'RATE_LIMITED' }, 429);
    try {
      return await route(request);
    } catch (error) {
      console.error(bucket, error?.code || error?.name || 'failed');
      return inboxJson({ error: 'SERVER_ERROR' }, 500);
    }
  };
}

export async function inboxBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) return null;
  return request.json().catch(() => null);
}
