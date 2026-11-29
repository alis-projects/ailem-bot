import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../src/lib/supabase-server';
import { checkAdmin } from '../../../../src/lib/adminAuth';

export const dynamic = 'force-dynamic';

// Admin only: the caller's Supabase session must belong to an admin_users row
// (replaces the shared x-admin-password, whose value was in the public bundle)
async function authenticateAdmin(request) {
  const admin = await checkAdmin(request, createServerSupabaseClient({ noStore: true }));
  if (admin.status) {
    const error = new Error(admin.status === 403 ? 'Forbidden' : admin.status === 401 ? 'Unauthorized' : 'Admin check failed');
    error.statusCode = admin.status;
    throw error;
  }
}

function mapFromDB(data) {
  return {
    id: data.id,
    courier: data.courier,
    state: data.state,
    firstKg: data.first_kg,
    additionalKg: data.additional_kg,
    paymentType: data.payment_type || 'prepaid',
  };
}

export async function GET(request) {
  try {
    await authenticateAdmin(request);
    const supabaseAdmin = createServerSupabaseClient({ noStore: true });

    const { data, error } = await supabaseAdmin
      .from('shipping_rates')
      .select('*')
      .order('courier', { ascending: true });

    if (error) throw error;
    return NextResponse.json(data.map(mapFromDB));
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode || 500 });
  }
}

export async function POST(request) {
  try {
    await authenticateAdmin(request);
    const supabaseAdmin = createServerSupabaseClient({ noStore: true });
    const body = await request.json();

    const dbData = {
      courier: body.courier,
      state: body.state,
      first_kg: body.firstKg,
      additional_kg: body.additionalKg,
      payment_type: body.paymentType || 'prepaid',
    };

    const { data, error } = await supabaseAdmin.from('shipping_rates').insert([dbData]).select().single();
    if (error) throw error;
    return NextResponse.json(mapFromDB(data));
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode || 500 });
  }
}

export async function PUT(request) {
  try {
    await authenticateAdmin(request);
    const supabaseAdmin = createServerSupabaseClient({ noStore: true });
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const body = await request.json();

    const dbUpdates = {};
    if (body.courier !== undefined) dbUpdates.courier = body.courier;
    if (body.state !== undefined) dbUpdates.state = body.state;
    if (body.firstKg !== undefined) dbUpdates.first_kg = body.firstKg;
    if (body.additionalKg !== undefined) dbUpdates.additional_kg = body.additionalKg;
    if (body.paymentType !== undefined) dbUpdates.payment_type = body.paymentType;

    const { data, error } = await supabaseAdmin.from('shipping_rates').update(dbUpdates).eq('id', id).select().single();
    if (error) throw error;
    return NextResponse.json(mapFromDB(data));
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode || 500 });
  }
}

export async function DELETE(request) {
  try {
    await authenticateAdmin(request);
    const supabaseAdmin = createServerSupabaseClient({ noStore: true });
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    const { error } = await supabaseAdmin.from('shipping_rates').delete().eq('id', id);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode || 500 });
  }
}
