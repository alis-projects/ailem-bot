import { ADDRESS_COLUMNS, addressEndpoint, addressError, addressResponse, readAddress } from '../../../../../src/lib/customerAddresses';
import { UUID_RE } from '../../../../../src/lib/http/request';

export const dynamic = 'force-dynamic';

export const PATCH = addressEndpoint('update', async (request, { supabase, customer, params }) => {
  const { id } = await params;
  const draft = await readAddress(request);
  if (!UUID_RE.test(id) || !draft) return addressError('BAD_ADDRESS', 400);
  const { data, error } = await supabase.from('customer_addresses')
    .update(draft.fields).eq('user_id', customer.id).eq('id', id)
    .select(ADDRESS_COLUMNS).maybeSingle();
  if (error) throw error;
  if (!data) return addressError('ADDRESS_NOT_FOUND', 404);
  return addressResponse({ address: data });
});

export const DELETE = addressEndpoint('delete', async (_request, { supabase, customer, params }) => {
  const { id } = await params;
  if (!UUID_RE.test(id)) return addressError('BAD_ADDRESS', 400);
  const { error } = await supabase.from('customer_addresses')
    .delete().eq('user_id', customer.id).eq('id', id);
  if (error) throw error;
  return addressResponse({ ok: true });
});
