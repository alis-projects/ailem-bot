// Server-only: the buyer's proof for the payment status page.
//
// When an order is created the buyer gets a random token (also put into the
// Payme return link). Only its SHA-256 is stored (orders.status_token_hash).
// With the token — or as the signed-in owner — /api/orders/status shows the
// order; anyone who only knows the order number sees its number and status.
import { createHash, randomBytes, timingSafeEqual } from 'crypto';

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

export const hashStatusToken = (token) => createHash('sha256').update(String(token)).digest('hex');

export function newStatusToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashStatusToken(token) };
}

export function statusTokenMatches(token, storedHash) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return false;
  if (typeof storedHash !== 'string' || !/^[0-9a-f]{64}$/.test(storedHash)) return false;
  const a = Buffer.from(hashStatusToken(token), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
