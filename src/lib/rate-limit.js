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

// One line a minute with the number of refused requests per counter, only when
// there are any. Names of counters only: no address, account or request data.
// Written to stdout, since console.* is removed from production builds.
const REPORT_INTERVAL = 60_000;
const refusals = new Map();
let reportTimer = null;

function reportRefusals() {
  clearTimeout(reportTimer);
  reportTimer = null;
  if (!refusals.size) return;
  process.stdout.write(`${JSON.stringify({ event: 'rate_limited', refused: Object.fromEntries(refusals) })}\n`);
  refusals.clear();
}

function countRefusal(bucket) {
  refusals.set(bucket, (refusals.get(bucket) || 0) + 1);
  if (reportTimer) return;
  reportTimer = setTimeout(reportRefusals, REPORT_INTERVAL);
  reportTimer.unref?.();
  // A restart, for example a deployment, must not lose the last minute.
  if (!process.listeners('exit').includes(reportRefusals)) process.once('exit', reportRefusals);
}

/**
 * @param {Request} request
 * @param {{ bucket: string, maxRequests?: number, windowMs?: number, subject?: string }} options
 *   bucket: the name of the counter. Required, so that a busy route cannot
 *   block another one by accident. Refusals are logged under this name, so
 *   never build it from customer data.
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
    countRefusal(bucket);
    return { success: false, remaining: 0 };
  }

  return { success: true, remaining: maxRequests - entry.count };
}
