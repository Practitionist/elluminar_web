import "server-only";

import { purgeAuditRequestContext } from "@/lib/audit";
import { maintainChats } from "@/lib/chat/sync";
import { remindAboutDisputes } from "@/lib/commerce/disputes";
import { emptyOldPaymentMessages } from "@/lib/commerce/payment-messages";
import { grantPeriodCredits } from "@/lib/commerce/subscriptions";
import { remindAboutGstLimit } from "@/lib/commerce/turnover";
import { issueMissingProjectCredentials, restoreCourseCredentials } from "@/lib/credentials/retry";
import { followUpComplaints, purgeComplaints } from "@/lib/complaints/daily";
import { purgeBrowserMessages } from "@/lib/browser-messages/outbox";
import { db } from "@/lib/db";
import { purgeOutbox } from "@/lib/email/outbox";
import { remindAboutContractPayments } from "@/lib/enterprise/contract-payments";
import { endLicensedAccess } from "@/lib/enterprise/licensed-access";
import { deleteOldReportFiles, generateReport } from "@/lib/enterprise/reports";
import { remindAboutTrialEnds } from "@/lib/enterprise/trials";
import { purgeInterests } from "@/lib/interests/entries";
import { revokeLapsedSubscriptionAccess } from "@/lib/learning/access-grants";
import { remindAboutDueDates } from "@/lib/learning/due-date-reminders";
import { clearOldRecordings } from "@/lib/learning/class-recording";
import { finalizeExpiredQuizAttempts } from "@/lib/learning/quiz-attempts";
import { remindAboutKickoffLinks } from "@/lib/learning/kickoff-call";
import { remindAboutVacancies } from "@/lib/learning/vacancy-reminders";
import { purgeNotices } from "@/lib/notices";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { purgeHeldAddresses } from "@/lib/portfolio/address";
import { runErasures } from "@/lib/privacy/erase";
import { purgeReviews } from "@/lib/reviews/daily";
import { tellStaffWhatWaits } from "@/lib/staff-work";
import { clearUnfinishedUploads } from "@/lib/storage";
import { runSteps, timeIsUp, type TimedStep, type Until } from "@/lib/timed-steps";
import { clearUnusedVideos, remindAboutVideoMinutes } from "@/lib/video/jobs";

/** Audit rows about a count rather than one row. */
const AGGREGATE_ENTITY_ID = "daily-maintenance";

const DAY = 86_400_000;
const CREDIT_BATCH = 200;

type Results = Record<string, number>;
type Step = (now: Date, until: Until) => Promise<Results>;

async function auditCount(action: string, entityType: string, count: number) {
  if (count === 0) return;
  await db.auditLog.create({
    data: {
      actorKind: "SYSTEM",
      action,
      entityType,
      entityId: AGGREGATE_ENTITY_ID,
      changes: { create: [{ field: "count", after: String(count) }] },
    },
  });
}

/**
 * The daily jobs, cheapest first: one statement each, then the steps that work row by
 * row. A step that fails is reported and the others still run; all are safe to repeat. How long each may take: `TIMES`.
 *
 * An access grant with an end date needs no step: readers compare the date.
 */
const STEPS = {
  async staleCarts(now) {
    const { count } = await db.cart.updateMany({
      where: { status: "ACTIVE", updatedAt: { lt: new Date(now.getTime() - 30 * DAY) } },
      data: { status: "ABANDONED" },
    });
    return { cartsAbandoned: count };
  },

  // Expiry is bookkeeping, not a refusal: a capture that arrives later is
  // still fulfilled (EXPIRED is payable — see `fulfillCapturedPayment`).
  async pendingOrders(now) {
    const { count } = await db.order.updateMany({
      where: { status: "PENDING_PAYMENT", expiresAt: { lt: now } },
      data: { status: "EXPIRED" },
    });
    return { ordersExpired: count };
  },

  // A lapsed subscription keeps its access until the paid period ends.
  async lapsedSubscriptions(now) {
    return { subscriptionGrantsRevoked: await revokeLapsedSubscriptionAccess(now) };
  },

  /** Addresses and user agents behind old audit rows. */
  async auditContexts(now) {
    return { auditContextsPurged: await purgeAuditRequestContext(now) };
  },

  /** Reminder emails, which hold personal data. */
  async outboxEmails(now) {
    return { outboxEmailsPurged: await purgeOutbox(now) };
  },

  /** Messages in the browser, which say who was told of what. */
  async browserMessages(now) {
    return { browserMessagesPurged: await purgeBrowserMessages(now) };
  },

  /** Closed complaints past their time, which hold personal data. */
  async closedComplaints(now) {
    return { complaintsPurged: await purgeComplaints(now) };
  },

  /** What a review said before it was changed, and reviews their writer deleted. */
  async oldReviews(now) {
    return purgeReviews(now);
  },

  /** Who waited for a course or project: told, taken back, never confirmed, or a year old. */
  async interests(now) {
    return { interestsPurged: await purgeInterests(now) };
  },

  /** Portfolio addresses that somebody gave up a year ago. */
  async portfolioAddresses(now) {
    return { portfolioAddressesFreed: await purgeHeldAddresses(now) };
  },

  /** Accounts whose owners asked for erasure, once the waiting time is over and nothing is in the way. */
  async erasures(now, until) {
    return runErasures(now, until);
  },

  /** Notices in the app that are a year old. */
  async oldNotices(now, until) {
    return { noticesPurged: await purgeNotices(now, until) };
  },

  /** The text of messages from the payment provider, which holds buyers' names, emails and phone numbers. */
  async oldPaymentMessages(now, until) {
    return emptyOldPaymentMessages(now, until);
  },

  /** Files of colleges' reports. Before the next step, which deletes them from storage. */
  async oldReportFiles(now, until) {
    return deleteOldReportFiles(now, until);
  },

  /** Files whose upload was started and never finished, and files that nothing needs any more. */
  async unfinishedUploads(now, until) {
    return clearUnfinishedUploads(now, until);
  },

  /** Chats past their time, people who were erased, and the chat service's limit of people per month. */
  async chats(now, until) {
    return maintainChats(now, until);
  },

  /** Webhooks the sweeper could not recover: surfaced, not retried. */
  async failingWebhooks() {
    const failing = await db.webhookEvent.count({
      where: { status: "FAILED", attempts: { gte: 3 } },
    });
    await auditCount("cron.webhooks.failing", "WebhookEvent", failing);
    return { failingWebhooks: failing };
  },

  async licenseRenewals(now) {
    const due = await db.license.count({
      where: {
        status: "ACTIVE",
        basis: "PAID",
        endsAt: { gte: now, lte: new Date(now.getTime() + 30 * DAY) },
      },
    });
    await auditCount("cron.licenses.renewals_due", "License", due);
    return { renewalsDue: due };
  },

  // One transaction per licence: it expires, and the access and unfinished project runs it paid for
  // end with it. One that fails stays ACTIVE and is picked up again tomorrow.
  async endedLicenses(now, until) {
    const ended = await db.license.findMany({
      where: { status: "ACTIVE", endsAt: { lte: now } },
      orderBy: { endsAt: "asc" },
      select: { id: true },
    });
    const failures = createRunReporter("maintenance");
    const results = {
      licensesExpired: 0,
      licensesFailed: 0,
      licensedGrantsRevoked: 0,
      licensedRunsWithdrawn: 0,
    };
    for (const { id } of ended) {
      if (timeIsUp(until)) break;
      try {
        const outcome = await db.$transaction(
          async (tx) => {
            const expired = await tx.license.updateMany({
              where: { id, status: "ACTIVE", endsAt: { lte: now } },
              data: { status: "EXPIRED" },
            });
            return expired.count === 1
              ? endLicensedAccess(tx, { licenseId: id }, "LICENSE_ENDED")
              : null;
          },
          { timeout: 30_000, maxWait: 5_000 },
        );
        if (!outcome) continue;
        results.licensesExpired += 1;
        results.licensedGrantsRevoked += outcome.grantsRevoked;
        results.licensedRunsWithdrawn += outcome.runsWithdrawn;
      } catch (err) {
        results.licensesFailed += 1;
        failures.add("licence-expiry-failed", err, { licenseId: id });
      }
    }
    failures.flush();
    return results;
  },

  /** Disputes whose reply to the bank is due soon. */
  async disputeDeadlines(now, until) {
    return remindAboutDisputes(now, until);
  },

  /** Mail about complaints that could not go out. */
  async complaints(now, until) {
    return followUpComplaints(now, until);
  },

  /** Yearly sales against the turnover at which GST registration is due. */
  async gstLimit(now) {
    return remindAboutGstLimit(now);
  },

  /** Contracts of colleges and companies whose payment is due soon or late: staff are reminded. */
  async contractPayments(now) {
    return remindAboutContractPayments(now);
  },

  /** Free trials that end within a week: their students and the college are told. */
  async trialsEnding(now, until) {
    return remindAboutTrialEnds(now, until);
  },

  /** Projects in progress without a mentor: staff are reminded, and the refund option is announced. */
  async mentorVacancies(now, until) {
    return remindAboutVacancies(now, until);
  },

  /** Kickoffs in the next days that nobody could join: staff are reminded. */
  async kickoffLinks(now) {
    return remindAboutKickoffLinks(now);
  },

  /** Projects and reviews that are due soon or late: the student and the mentor are told. */
  async dueDates(now, until) {
    return remindAboutDueDates(now, undefined, until);
  },

  /** Everything that waits for a person: one notice to staff, and an email later to those who have not read it. */
  async staffWork(now) {
    return tellStaffWhatWaits(now);
  },

  /** Timed quiz attempts that ran out and were never opened again: graded on what was saved. */
  async expiredQuizAttempts(now, until) {
    return finalizeExpiredQuizAttempts({}, now, until);
  },

  /** Projects that passed but whose credential could not be issued at the time. */
  async missingCredentials(now, until) {
    return issueMissingProjectCredentials(now, until);
  },

  /** Certificates lost to a refund, of learners who enrolled again, that could not be given back at the time. */
  async refundedCertificates(now, until) {
    return restoreCourseCredentials(now, until);
  },

  // Exports whose `after()` was cut short. Staleness is judged by last activity, so a
  // running report is not re-entered; the claim in `generateReport` is the second guard.
  async stuckReports(now, until) {
    const stuck = await db.reportExport.findMany({
      where: {
        status: { in: ["QUEUED", "RUNNING"] },
        updatedAt: { lt: new Date(now.getTime() - 15 * 60_000) },
      },
      orderBy: { updatedAt: "asc" },
      take: 5,
      select: { id: true },
    });
    const failures = createRunReporter("maintenance");
    let reportsRetried = 0;
    for (const { id } of stuck) {
      if (timeIsUp(until)) break;
      reportsRetried += 1;
      try {
        await generateReport(id);
      } catch (err) {
        failures.add("report-retry-failed", err, { reportExportId: id });
      }
    }
    failures.flush();
    return { reportsRetried };
  },

  /** Recordings of classes that were kept long enough. */
  async oldRecordings(now, until) {
    return clearOldRecordings(now, until);
  },

  /** Uploads of videos that were never finished, and videos that nothing uses. */
  async unusedVideos(now, until) {
    return clearUnusedVideos(now, until);
  },

  /** Minutes of video watched this month against the number in the settings. */
  async videoMinutes(now) {
    return remindAboutVideoMinutes(now);
  },

  // Backstop for the grant made when a charge arrives. Last, because it is the only
  // step whose length grows with the number of subscribers.
  async periodCredits(_now, until) {
    const failures = createRunReporter("maintenance");
    let refreshed = 0;
    let failed = 0;
    let lastId: string | undefined;
    for (;;) {
      const batch = await db.subscription.findMany({
        where: {
          status: { in: ["ACTIVE", "TRIALING"] },
          currentPeriodStart: { not: null },
          id: lastId ? { gt: lastId } : undefined,
        },
        orderBy: { id: "asc" },
        take: CREDIT_BATCH,
        select: { id: true },
      });
      for (const { id } of batch) {
        if (timeIsUp(until)) break;
        lastId = id;
        try {
          await grantPeriodCredits(id);
          refreshed += 1;
        } catch (err) {
          failed += 1;
          failures.add("credit-grant-failed", err, { subscriptionId: id });
        }
      }
      if (timeIsUp(until)) {
        failures.add("credit-grants-cut-short", new Error("credit refresh ran out of time"), {
          lastId,
        });
        break;
      }
      if (batch.length < CREDIT_BATCH) break;
    }
    failures.flush();
    return { creditsRefreshed: refreshed, creditsFailed: failed };
  },
} satisfies Record<string, Step>;

/** One statement, or a few of a fixed number. */
const QUICK = [2, 1] as const;

/**
 * For how many seconds each step can begin something new, and how long the last thing may then take. Together they fit into the
 * run (`src/lib/timed-steps.ts`); what a step leaves over goes to the next, so on an ordinary day the last one has most of it.
 */
const TIMES: Record<keyof typeof STEPS, readonly [begins: number, ends: number]> = {
  staleCarts: QUICK,
  pendingOrders: QUICK,
  lapsedSubscriptions: QUICK,
  auditContexts: QUICK,
  outboxEmails: QUICK,
  browserMessages: QUICK,
  closedComplaints: QUICK,
  oldReviews: QUICK,
  interests: QUICK,
  portfolioAddresses: QUICK,
  erasures: [20, 12],
  oldNotices: [3, 2],
  oldPaymentMessages: [8, 4],
  oldReportFiles: [3, 2],
  unfinishedUploads: [6, 4],
  chats: [8, 8],
  failingWebhooks: QUICK,
  licenseRenewals: QUICK,
  endedLicenses: [10, 5],
  disputeDeadlines: [3, 2],
  complaints: [6, 10],
  gstLimit: QUICK,
  contractPayments: QUICK,
  trialsEnding: [4, 2],
  mentorVacancies: [4, 2],
  kickoffLinks: QUICK,
  dueDates: [8, 4],
  staffWork: [3, 2],
  expiredQuizAttempts: [5, 3],
  missingCredentials: [5, 3],
  refundedCertificates: [5, 3],
  stuckReports: [5, 5],
  oldRecordings: [3, 5],
  unusedVideos: [6, 8],
  videoMinutes: [2, 8],
  periodCredits: [15, 5],
};

export const dailySteps = (now: Date): Record<string, TimedStep> =>
  Object.fromEntries(
    (Object.keys(STEPS) as Array<keyof typeof STEPS>).map((name) => {
      const [begins, ends] = TIMES[name];
      const step: Step = STEPS[name];
      return [name, { begins, ends, run: (until) => step(now, until) }];
    }),
  );

/** Runs every step. `failedSteps` names those that threw or did not end in their time, `cutShort` those that left something. */
export async function runDailyMaintenance(now = new Date()) {
  const { results, failedSteps, cutShort } = await runSteps(dailySteps(now), "daily-maintenance");
  return { results: Object.assign({}, ...Object.values(results)) as Results, failedSteps, cutShort };
}
