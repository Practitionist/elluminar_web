import "server-only";

import * as Sentry from "@sentry/nextjs";

import { grantPeriodCredits } from "@/lib/commerce/subscriptions";
import { db } from "@/lib/db";
import { createRunReporter } from "@/lib/observability/throttled-capture";

/** Audit rows about a count rather than one row point at the nil UUID. */
const AGGREGATE_ENTITY_ID = "00000000-0000-0000-0000-000000000000";

const DAY = 86_400_000;
const CREDIT_BATCH = 200;
/** Well inside the 300 seconds a function gets, so the run always reports its result. */
const CREDIT_BUDGET_MS = 180_000;

type Results = Record<string, number>;
type Step = (now: Date) => Promise<Results>;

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
 * row. A step that fails is reported and the others still run; all are safe to repeat.
 */
const STEPS: Record<string, Step> = {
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

  async endedLicenses(now) {
    const { count } = await db.orgLicense.updateMany({
      where: { status: "ACTIVE", endsAt: { lt: now } },
      data: { status: "EXPIRED" },
    });
    return { licensesExpired: count };
  },

  // Exactly the enrollments an expired licence granted (orgLicenseId attribution).
  async licensedEnrollments(now) {
    const { count } = await db.enrollment.updateMany({
      where: { status: "ACTIVE", orgLicense: { status: "EXPIRED", endsAt: { lt: now } } },
      data: { status: "EXPIRED", expiresAt: now },
    });
    return { licensedEnrollmentsExpired: count };
  },

  // A lapsed subscription keeps its enrollments until the paid period ends.
  async lapsedSubscriptions(now) {
    const { count } = await db.enrollment.updateMany({
      where: {
        status: "ACTIVE",
        subscription: {
          status: { in: ["PAST_DUE", "CANCELLED", "EXPIRED"] },
          currentPeriodEnd: { lt: now },
        },
      },
      data: { status: "EXPIRED", expiresAt: now },
    });
    return { enrollmentsExpired: count };
  },

  async pastExpiryEnrollments(now) {
    const { count } = await db.enrollment.updateMany({
      where: { status: "ACTIVE", expiresAt: { lt: now } },
      data: { status: "EXPIRED" },
    });
    return { expiredEnrollmentsSwept: count };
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
    const due = await db.orgLicense.count({
      where: { status: "ACTIVE", endsAt: { gte: now, lte: new Date(now.getTime() + 30 * DAY) } },
    });
    await auditCount("cron.licenses.renewals_due", "OrgLicense", due);
    return { renewalsDue: due };
  },

  // Exports whose `after()` was cut short. Staleness is judged by last activity, so a
  // running report is not re-entered; the claim in `generateReport` is the second guard.
  async stuckReports(now) {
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
    for (const { id } of stuck) {
      try {
        const { generateReport } = await import("@/lib/enterprise/reports");
        await generateReport(id);
      } catch (err) {
        failures.add("report-retry-failed", err, { reportExportId: id });
      }
    }
    failures.flush();
    return { reportsRetried: stuck.length };
  },

  // Backstop for the grant made when a charge arrives. Last, because it is the only
  // step whose length grows with the number of subscribers.
  async periodCredits() {
    const startedAt = Date.now();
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
        lastId = id;
        try {
          await grantPeriodCredits(id);
          refreshed += 1;
        } catch (err) {
          failed += 1;
          failures.add("credit-grant-failed", err, { subscriptionId: id });
        }
      }
      if (batch.length < CREDIT_BATCH) break;
      if (Date.now() - startedAt > CREDIT_BUDGET_MS) {
        failures.add("credit-grants-cut-short", new Error("credit refresh ran out of time"), {
          lastId,
        });
        break;
      }
    }
    failures.flush();
    return { creditsRefreshed: refreshed, creditsFailed: failed };
  },
};

/** Runs every step. `failedSteps` names those that threw. */
export async function runDailyMaintenance(now = new Date()) {
  const results: Results = {};
  const failedSteps: string[] = [];
  for (const [name, step] of Object.entries(STEPS)) {
    try {
      Object.assign(results, await step(now));
    } catch (err) {
      failedSteps.push(name);
      Sentry.captureException(err, { tags: { cron: "daily-maintenance", step: name } });
    }
  }
  return { results, failedSteps };
}
