import { createServerSupabaseClient } from './supabase-server';

const TTL_SECONDS = 30;
const MAX_ENTRIES = 128;

// Cache only public data. Calls joining an in-flight read reuse its result.
export function cachePublicRead(load) {
  const entries = new Map();

  return async (key = '', allowLoad = () => true) => {
    let entry = entries.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (!allowLoad()) return null;
      const fresh = { expiresAt: Infinity };
      fresh.result = Promise.resolve().then(async () => {
        const supabase = createServerSupabaseClient({ noStore: true });
        const body = await load(supabase, key);
        fresh.expiresAt = Date.now() + TTL_SECONDS * 1000;
        return body;
      });
      entries.delete(key);
      if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value);
      entries.set(key, fresh);
      entry = fresh;
    }

    try {
      const body = await entry.result;
      // Send only the remaining TTL so downstream caches cannot extend it.
      return { body, maxAge: Math.max(0, Math.floor((entry.expiresAt - Date.now()) / 1000)) };
    } catch (error) {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    }
  };
}
