import { NextResponse } from "next/server";

/**
 * Closed. No video or class has Fermion as its provider any more (issue #113, decision 0011), so an event could change
 * nothing. The route goes with `src/lib/fermion` when the video work replaces it (issue #45).
 */
export function POST() {
  return NextResponse.json({ error: "webhook not configured" }, { status: 503 });
}
