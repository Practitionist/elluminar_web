import { NextResponse } from "next/server";

import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const TIMEOUT_MS = 2_000;

/** For uptime checks: 200 when the database answers, 503 when it does not. Public, so no details. */
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let healthy = false;
  try {
    await Promise.race([
      db.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
      }),
    ]);
    healthy = true;
  } catch {
    // The status is the whole answer; a failing database is reported by the requests that need it.
  } finally {
    clearTimeout(timer);
  }
  return NextResponse.json(
    { ok: healthy },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
