// Shared cache for guest-only data. Never use this for session-aware reads.
import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../supabase-server';
import { rateLimit } from '../rate-limit';
import { jsonError } from './response';

const TTL_SECONDS = 30;
const MAX_ENTRIES = 128;
const NO_STORE = { 'Cache-Control': 'no-store' };

export function publicRead(route, load, getKey = () => '') {
  const entries = new Map();

  return async (request, context) => {
    const { success } = rateLimit(request, { maxRequests: 120, windowMs: 60_000, bucket: route });
    if (!success) return jsonError('RATE_LIMITED', 429, { headers: NO_STORE });

    const key = await getKey(context);
    if (key === null) return jsonError('NOT_FOUND', 404, { headers: NO_STORE });

    let entry = entries.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      entry = { expiresAt: Infinity };
      const newEntry = entry;
      newEntry.result = Promise.resolve().then(async () => {
        const supabase = createServerSupabaseClient({ noStore: true });
        const body = await load(supabase, key);
        newEntry.expiresAt = Date.now() + TTL_SECONDS * 1000;
        return body;
      });
      entries.delete(key);
      if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value);
      entries.set(key, newEntry);
    }

    try {
      const body = await entry.result;
      if (body === null) return jsonError('NOT_FOUND', 404, { headers: NO_STORE });
      // Send only the remaining TTL so downstream caches cannot extend it.
      const age = Math.max(0, Math.floor((entry.expiresAt - Date.now()) / 1000));
      return NextResponse.json(body, { headers: { 'Cache-Control': `public, max-age=${age}, s-maxage=${age}` } });
    } catch (error) {
      if (entries.get(key) === entry) entries.delete(key);
      console.error(`${route}: public read failed`, error?.code || error?.name);
      return jsonError('UNAVAILABLE', 503, { headers: NO_STORE });
    }
  };
}
