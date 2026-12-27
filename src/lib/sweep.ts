import "server-only";

import { retryChatEvents } from "@/lib/chat/events";
import { syncChats } from "@/lib/chat/sync";
import { requestCohortRefunds } from "@/lib/commerce/cohort-refunds";
import { sweepDisputes } from "@/lib/commerce/disputes";
import { retryFailedRazorpayEvents } from "@/lib/commerce/razorpay-events";
import { reconcileUnpaidOrders } from "@/lib/commerce/reconcile";
import { sweepStuckRefunds } from "@/lib/commerce/refunds";
import { sweepBrowserMessages, sweepReminders } from "@/lib/reminders";
import { runSteps, type TimedStep } from "@/lib/timed-steps";
import { sweepVideos } from "@/lib/video/jobs";

/**
 * The sweep, run every few minutes (`/api/cron/sweep`): the second net under the payment webhook, and what sends reminders. Each
 * step can be repeated, and what one does not reach in its time is left to the next run. How the time is shared:
 * docs/start-here/05-async-and-reliability.md, "The time of a run".
 */
export const SWEEP_STEPS: Record<string, TimedStep> = {
  /** Emails that are due. First, because a class that is near can't wait until the payment provider has answered. */
  reminders: { begins: 45, ends: 10, run: (until) => sweepReminders(new Date(), until) },
  /** Messages in the browser that are due. */
  browserMessages: { begins: 15, ends: 10, run: (until) => sweepBrowserMessages(new Date(), undefined, until) },
  /** Payment events whose handling failed or died on the way: handled again. */
  webhookEvents: { begins: 25, ends: 10, run: (until) => retryFailedRazorpayEvents(new Date(), until) },
  /** Refunds stuck in PROCESSING, after a crash or a timeout of the provider: finished or failed. */
  refunds: { begins: 25, ends: 10, run: (until) => sweepStuckRefunds(new Date(), until) },
  /** Disputes whose payment was recorded after them, or whose loss waited for a refund. So they come after the refunds. */
  disputes: { begins: 10, ends: 5, run: (until) => sweepDisputes(until) },
  /**
   * Seats of cancelled cohorts whose money nobody asked back yet: asked for, for staff to approve. After the disputes, because
   * a seat in dispute waits for the bank. It asks no other service and has a limit of its own, so many seats a run.
   */
  cohortRefunds: { begins: 10, ends: 5, run: () => requestCohortRefunds() },
  /** Orders that expired in the last day: the provider is asked whether they were paid. */
  unpaidOrders: { begins: 30, ends: 10, run: (until) => reconcileUnpaidOrders(new Date(), until) },
  /** Chat events that failed: handled. Who is in each chat: compared and corrected. */
  chats: {
    begins: 25,
    ends: 10,
    run: async (until) => ({
      ...(await retryChatEvents(new Date(), until)),
      ...(await syncChats({ all: true }, { until })),
    }),
  },
  /** Uploaded videos that should be ready by now: the video host is asked. */
  videos: { begins: 15, ends: 10, run: (until) => sweepVideos(new Date(), until) },
};

export const runSweep = () => runSteps(SWEEP_STEPS, "sweep");
