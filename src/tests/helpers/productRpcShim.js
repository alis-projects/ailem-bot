// Test helper: the admin product RPCs (add-product-admin-rpcs.sql) emulated
// on top of a test file's in-memory supabase table builder, so UI tests keep
// exercising the real api.js → RPC path. Journal rows are recorded in
// shim.journal (the database writes them in the same transaction).
export function productRpcShim(from) {
  const journal = [];
  const rpc = async (fn, args = {}) => {
    if (fn === 'get_catalog_product') {
      return from('products').select().eq('id', args.p_id).single();
    }
    if (fn === 'admin_save_product') {
      if (!args.p_id) {
        const res = await from('products').insert([args.p_data]).select().single();
        if (res.error) return { data: null, error: res.error };
        journal.push({ action: args.p_meta?.copied_from_id ? 'product.copy' : 'product.create', id: res.data.id, meta: args.p_meta || {} });
        return { data: { result: 'ok', product: res.data }, error: null };
      }
      let q = from('products').update(args.p_data).eq('id', args.p_id);
      if (args.p_expected_updated_at) q = q.eq('updated_at', args.p_expected_updated_at);
      const res = await q.select().maybeSingle();
      if (res.error) return { data: null, error: res.error };
      if (!res.data) return { data: { result: 'stale' }, error: null };
      journal.push({ action: 'product.update', id: args.p_id, fields: Object.keys(args.p_data) });
      return { data: { result: 'ok', product: res.data }, error: null };
    }
    if (fn === 'admin_set_product_visible') {
      const res = await from('products').update({ visible: args.p_visible }).eq('id', args.p_id).select().single();
      if (res.error) return { data: null, error: res.error };
      journal.push({ action: args.p_visible ? 'product.publish' : 'product.hide', id: args.p_id });
      return { data: { result: 'ok', product: res.data }, error: null };
    }
    if (fn === 'admin_delete_product') {
      const res = await from('products').delete().eq('id', args.p_id).select('id');
      if (res.error) return { data: null, error: res.error };
      if (!res.data || res.data.length === 0) return { data: { result: 'not_found' }, error: null };
      journal.push({ action: 'product.delete', id: args.p_id });
      return { data: { result: 'ok' }, error: null };
    }
    return { data: null, error: { code: 'PGRST202', message: `Could not find the function ${fn}` } };
  };
  rpc.journal = journal;
  return rpc;
}
