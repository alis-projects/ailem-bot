// Server-only readers shared by the storefront, proxy and the public API.
import { cachePublicRead } from './publicReadCache';
import { createServerSupabaseClient } from './supabase-server';
import { readPublicCatalog, readPublicCategories, readPublicProduct, readPublicProductVisibility } from './publicCatalog';
import { readPublicSettings, readPublicPoints, readPublicRates } from './publicStorefront';

export const readCatalog = cachePublicRead(readPublicCatalog);
export const readCategories = cachePublicRead(readPublicCategories);
export const readProduct = cachePublicRead(readPublicProduct);
export const readSettings = cachePublicRead(readPublicSettings);
export const readPoints = cachePublicRead(readPublicPoints);
export const readRates = cachePublicRead(readPublicRates);


// The website checks current visibility on every navigation. It uses the same
// query and payload as the API, with no shared cache on the HTML path.
export function readProductPage(id) {
  return readPublicProduct(createServerSupabaseClient({ noStore: true }), id);
}

export function readProductVisibility(id, signal) {
  return readPublicProductVisibility(createServerSupabaseClient({ noStore: true }), id, signal);
}
