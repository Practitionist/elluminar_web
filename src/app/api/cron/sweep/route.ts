import * as Sentry from "@sentry/nextjs";
import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/env";
import { retryFailedRazorpayEvents } from "@/lib/commerce/razorpay-events";
import { reconcileUnpaidOrders } from "@/lib/commerce/reconcile";
import { sweepStuckRefunds } from "@/lib/commerce/refunds";
import { bearerMatches } from "@/lib/http-guards";

/**
 * Money-path sweeper, run every few minutes. The second net under the webhook:
 *  1. webhook events whose processing failed or died mid-flight → reprocess
 *  2. refunds stuck in PROCESSING (crash or provider timeout) → finish or fail
 *  3. orders about to expire → ask the provider whether they were paid
 *
 * Each step is idempotent and bounded, and one step failing does not skip the
 * others. Vercel Schedules (`vercel.ts`) calls it with GET.
 */
async function sweep(request: NextRequest) {
  if (!bearerMatches(request.headers.get("authorization"), env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const results: Record<string, unknown> = {};
  let failed = false;
  const steps = {
    webhookEvents: retryFailedRazorpayEvents,
    refunds: sweepStuckRefunds,
    unpaidOrders: reconcileUnpaidOrders,
  };
  for (const [name, run] of Object.entries(steps)) {
    try {
      results[name] = await run();
    } catch (err) {
      failed = true;
      results[name] = "failed";
      Sentry.captureException(err, { tags: { cron: "sweep", step: name } });
    }
  }
  return NextResponse.json({ ok: !failed, results }, { status: failed ? 500 : 200 });
}

export const GET = sweep;
