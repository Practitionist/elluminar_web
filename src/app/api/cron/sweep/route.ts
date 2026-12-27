import * as Sentry from "@sentry/nextjs";
import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/env";
import { sweepDisputes } from "@/lib/commerce/disputes";
import { retryFailedRazorpayEvents } from "@/lib/commerce/razorpay-events";
import { reconcileUnpaidOrders } from "@/lib/commerce/reconcile";
import { sweepStuckRefunds } from "@/lib/commerce/refunds";
import { bearerMatches } from "@/lib/http-guards";
import { runMonitored } from "@/lib/observability/cron-monitor";
import { sweepReminders } from "@/lib/reminders";
import { sweepVideos } from "@/lib/video/jobs";

/**
 * Money-path sweeper, run every few minutes. The second net under the webhook:
 *  1. webhook events whose processing failed or died mid-flight → reprocess
 *  2. refunds stuck in PROCESSING (crash or provider timeout) → finish or fail
 *  3. disputes whose payment was recorded after them, or whose loss waited for a refund → settle
 *  4. orders that expired in the last day → ask the provider whether they were paid
 *  5. reminder emails that are due → send, within a time budget
 *  6. uploaded videos that should be ready by now → ask the video host, within a time budget
 * The last two come after the money steps, so that a slow provider never holds those up.
 *
 * Each step is idempotent and bounded, and one step failing does not skip the
 * others. Vercel Schedules (`vercel.ts`) calls it with GET.
 */
const STEPS = {
  webhookEvents: () => retryFailedRazorpayEvents(),
  refunds: () => sweepStuckRefunds(),
  // After the refunds, because a lost dispute waits for the one in flight.
  disputes: () => sweepDisputes(),
  unpaidOrders: () => reconcileUnpaidOrders(),
  reminders: () => sweepReminders(),
  videos: () => sweepVideos(),
};

async function runSweep() {
  const results: Record<string, unknown> = {};
  const failedSteps: string[] = [];
  for (const [name, run] of Object.entries(STEPS)) {
    try {
      results[name] = await run();
    } catch (err) {
      failedSteps.push(name);
      results[name] = "failed";
      Sentry.captureException(err, { tags: { cron: "sweep", step: name } });
    }
  }
  return { results, failedSteps };
}

async function sweep(request: NextRequest) {
  if (!bearerMatches(request.headers.get("authorization"), env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { results, failedSteps } = await runMonitored("money-sweep", runSweep);
  const ok = failedSteps.length === 0;
  return NextResponse.json({ ok, results }, { status: ok ? 200 : 500 });
}

export const GET = sweep;
