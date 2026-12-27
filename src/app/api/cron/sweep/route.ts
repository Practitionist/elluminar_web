import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/env";
import { bearerMatches } from "@/lib/http-guards";
import { runMonitored } from "@/lib/observability/cron-monitor";
import { runSweep } from "@/lib/sweep";

/** `FUNCTION_SECONDS` in `src/lib/timed-steps.ts`; the framework reads only a number that stands here. */
export const maxDuration = 300;

/** The sweep (`src/lib/sweep.ts`). Vercel Schedules (`vercel.ts`) calls it with GET and `Authorization: Bearer $CRON_SECRET`. */
async function sweep(request: NextRequest) {
  if (!bearerMatches(request.headers.get("authorization"), env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { results, failedSteps, cutShort } = await runMonitored("money-sweep", runSweep);
  const ok = failedSteps.length === 0;
  return NextResponse.json({ ok, results, failedSteps, cutShort }, { status: ok ? 200 : 500 });
}

export const GET = sweep;
