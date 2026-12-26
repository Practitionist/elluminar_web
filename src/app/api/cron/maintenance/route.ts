import * as Sentry from "@sentry/nextjs";
import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/env";
import { bearerMatches } from "@/lib/http-guards";
import { runDailyMaintenance } from "@/lib/maintenance";
import { runMonitored } from "@/lib/observability/cron-monitor";

/**
 * Daily maintenance (`src/lib/maintenance.ts`). Vercel Schedules (`vercel.ts`) calls it
 * with GET and `Authorization: Bearer $CRON_SECRET`. The frequent money-path sweeper is
 * separate: `/api/cron/sweep`.
 */
async function maintenance(request: NextRequest) {
  if (!bearerMatches(request.headers.get("authorization"), env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const { results, failedSteps } = await runMonitored("daily-maintenance", runDailyMaintenance);
    const ok = failedSteps.length === 0;
    return NextResponse.json({ ok, results, failedSteps }, { status: ok ? 200 : 500 });
  } catch (err) {
    Sentry.captureException(err, { tags: { cron: "daily-maintenance" } });
    return NextResponse.json({ error: "maintenance failed" }, { status: 500 });
  }
}

export const GET = maintenance;
