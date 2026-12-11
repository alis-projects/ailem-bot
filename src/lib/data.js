// SSR uses the same public readers as the API without an HTTP request to itself.
import { cache } from 'react';
import { UUID_RE } from './http/request';
import { readCatalog, readProductPage, readSettings } from './storefrontData';
import { createServerSupabaseClient } from './supabase-server';
import { storefrontCatalog, storefrontProduct } from '../utils/storefrontCatalog';

export async function getEssentialData() {
  const { body } = await readCatalog();
  return storefrontCatalog(body);
}

export const getProductById = cache(async (id) => {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return null;
  const body = await readProductPage(id.toLowerCase());
  return body ? storefrontProduct(body.product) : null;
});

export async function getAllProductIds() {
  const supabase = createServerSupabaseClient();

  const { data, error } = await supabase
    .from('products')
    .select('id')
    .or('visible.is.null,visible.eq.true'); // NULL counts as visible, as everywhere else

  if (error) return [];

  return data.map((p) => p.id);
}

export async function getAppSettings() {
  return (await readSettings()).body;
}
