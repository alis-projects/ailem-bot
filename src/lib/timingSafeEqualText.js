import { timingSafeEqual } from 'node:crypto';

// Compare the same UTF-8 text the protocol already expected.
export function timingSafeEqualText(expected, received) {
  if (typeof received !== 'string') return false;

  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes);
}
