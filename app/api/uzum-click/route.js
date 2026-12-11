import { NextResponse } from 'next/server';
import { UUID_RE } from '../../../src/lib/http/request';
import { readPublicProductVisibility } from '../../../src/lib/publicCatalog';
import { rateLimit } from '../../../src/lib/rate-limit';
import { createServerSupabaseClient } from '../../../src/lib/supabase-server';

const NO_STORE = { 'Cache-Control': 'no-store' };

function failure(error, status) {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

export async function POST(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return failure('BAD_REQUEST', 400);
  }

  if (!rateLimit(request, { maxRequests: 120, bucket: 'uzum-click' }).success) {
    return failure('RATE_LIMITED', 429);
  }

  const body = await request.json().catch(() => null);
  const productId = body?.productId;
  if (typeof productId !== 'string' || !UUID_RE.test(productId)) {
    return failure('BAD_REQUEST', 400);
  }

  try {
    const supabase = createServerSupabaseClient({ noStore: true });
    if (!await readPublicProductVisibility(supabase, productId)) {
      return failure('PRODUCT_NOT_FOUND', 404);
    }

    const { error } = await supabase.from('uzum_clicks').insert({ product_id: productId });
    if (error) throw error;
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  } catch (error) {
    console.error('uzum-click: tracking failed', error?.code ?? error?.name);
    return failure('UNAVAILABLE', 503);
  }
}
