import { NextResponse } from 'next/server';

// Preserve existing route-specific fields while standardizing the error code.
export function jsonError(error, status, { details, headers, body } = {}) {
  return NextResponse.json({ error, ...body, ...(details === undefined ? {} : { details }) }, { status, headers });
}
