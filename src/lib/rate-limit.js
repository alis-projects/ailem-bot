// Simple in-memory rate limiter for API routes
// Stores request counts per IP with sliding window

const rateLimitStore = new Map();

const CLEANUP_INTERVAL = 60_000;
let lastCleanup = Date.now();

function cleanup() {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL) return;
  lastCleanup = now;
  for (const [key, entry] of rateLimitStore) {
    if (now - entry.windowStart > entry.windowMs) {
      rateLimitStore.delete(key);
    }
  }
}

/**
 * @param {Request} request
 * @param {{ bucket: string, maxRequests?: number, windowMs?: number, subject?: string }} options
 *   bucket: the name of the counter. Required, so that a busy route cannot
 *   block another one by accident.
 *   subject: a verified account ID. Omit it to track requests by IP.
 * @returns {{ success: boolean, remaining: number }}
 */
export function rateLimit(request, { bucket, maxRequests = 30, windowMs = 60_000, subject } = {}) {
  if (!bucket) throw new Error('rateLimit: bucket is required');
  cleanup();

  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')
    || 'unknown';
  const now = Date.now();
  const key = subject ? `${bucket}:account:${subject}` : `${bucket}:${ip}`;

  const entry = rateLimitStore.get(key);

  if (!entry || now - entry.windowStart > windowMs) {
    rateLimitStore.set(key, { count: 1, windowStart: now, windowMs });
    return { success: true, remaining: maxRequests - 1 };
  }

  entry.count++;
  if (entry.count > maxRequests) {
    return { success: false, remaining: 0 };
  }

  return { success: true, remaining: maxRequests - entry.count };
}
