import { NextResponse } from 'next/server';
import { withAdmin } from '../../../../src/lib/http/auth';
import { sendInventoryAlerts } from '../../_lib/inventoryAlerts';

export const POST = withAdmin(async (_request, { supabase }) => {
  await sendInventoryAlerts(supabase);
  return new NextResponse(null, { status: 204 });
});
