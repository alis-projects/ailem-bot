import { ADDRESS_COLUMNS, addressEndpoint, addressError, addressResponse, readAddress } from '../../../../src/lib/customerAddresses';
import { UUID_RE } from '../../../../src/lib/http/request';

export const dynamic = 'force-dynamic';

export const GET = addressEndpoint('list', async (_request, { supabase, customer }) => {
  const { data, error } = await supabase.from('customer_addresses')
    .select(ADDRESS_COLUMNS).eq('user_id', customer.id)
    .order('created_at', { ascending: false }).order('id', { ascending: false });
  if (error) throw error;
  return addressResponse({ addresses: data });
});

export const POST = addressEndpoint('create', async (request, { supabase, customer }) => {
  const draft = await readAddress(request);
  if (typeof draft?.id !== 'string' || !UUID_RE.test(draft.id)) return addressError('BAD_ADDRESS', 400);
  const { id, fields } = draft;
  const result = await supabase.from('customer_addresses')
    .upsert({ user_id: customer.id, id, ...fields }, { onConflict: 'user_id,id', ignoreDuplicates: true })
    .select(ADDRESS_COLUMNS);
  if (result.error?.code === '23514' && result.error.message === 'customer_address_limit') {
    return addressError('ADDRESS_LIMIT_REACHED', 409);
  }
  if (result.error) throw result.error;
  const created = result.data?.[0];
  if (created) return addressResponse({ address: created }, 201);

  // Retrying a request after a lost response returns the same saved address.
  // Only PATCH can change the content of an existing address.
  const previous = await supabase.from('customer_addresses')
    .select(ADDRESS_COLUMNS).eq('user_id', customer.id).eq('id', id).maybeSingle();
  if (previous.error) throw previous.error;
  if (!previous.data || Object.entries(fields).some(([key, value]) => previous.data[key] !== value)) {
    return addressError('ADDRESS_ALREADY_SAVED', 409);
  }
  return addressResponse({ address: previous.data });
});
