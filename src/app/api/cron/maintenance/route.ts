import * as Sentry from "@sentry/nextjs";
import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/env";
import { bearerMatches } from "@/lib/http-guards";
import { grantPeriodCredits } from "@/lib/commerce/subscriptions";
import { purgeAuditRequestContext } from "@/lib/audit";
import { db } from "@/lib/db";
import { endLicensedAccess } from "@/lib/enterprise/licensed-access";
import { revokeCourseAccess } from "@/lib/learning/access-grants";

/** Audit rows about a count rather than one row. */
const AGGREGATE_ENTITY_ID = "daily-maintenance";

/**
 * Daily maintenance. Vercel Schedules (`vercel.ts`) calls it with GET and
 * `Authorization: Bearer $CRON_SECRET`. The frequent money-path sweeper is separate:
 * `/api/cron/sweep`.
 *  1. end the access of subscriptions that lapsed past their period end
 *  2. re-grant period credits for active subscriptions (new period keys)
 *  3. abandon stale carts; expire stale pending orders
 *  4. surface (don't retry) repeatedly-failing webhook events
 *  5. expire licences past their end: access and unfinished project runs go with them
 *  6. delete audit request contexts past their retention
 *
 * An access grant with an end date needs no job: readers compare the date.
 */
async function maintenance(request: NextRequest) {
  if (!bearerMatches(request.headers.get("authorization"), env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const results = await Sentry.withMonitor(
      "daily-maintenance",
      async () => {
        const now = new Date();
        const results: Record<string, number> = {};

        // 1. Lapsed subscriptions past their paid period → end their grants.
        const lapsed = await db.subscription.findMany({
          where: {
            status: { in: ["PAST_DUE", "CANCELLED", "EXPIRED"] },
            currentPeriodEnd: { lt: now },
            enrollmentGrants: { some: { revokedAt: null } },
          },
          select: { id: true },
        });
        for (const sub of lapsed) {
          const revoked = await db.$transaction((tx) =>
            revokeCourseAccess(tx, { subscriptionId: sub.id }, "SUBSCRIPTION_ENDED"),
          );
          results.subscriptionGrantsRevoked = (results.subscriptionGrantsRevoked ?? 0) + revoked;
        }

        // 2. Fresh period credits for active subscriptions.
        const active = await db.subscription.findMany({
          where: { status: { in: ["ACTIVE", "TRIALING"] } },
          select: { id: true },
        });
        for (const sub of active) {
          await grantPeriodCredits(sub.id);
        }
        results.creditsRefreshed = active.length;

        // 3. Stale carts + expired pending orders.
        const staleCarts = await db.cart.updateMany({
          where: {
            status: "ACTIVE",
            updatedAt: { lt: new Date(now.getTime() - 30 * 86400_000) },
          },
          data: { status: "ABANDONED" },
        });
        results.cartsAbandoned = staleCarts.count;
        // Expiry is bookkeeping, not a refusal: a capture that arrives later is
        // still fulfilled (EXPIRED is payable — see `fulfillCapturedPayment`).
        const expiredOrders = await db.order.updateMany({
          where: { status: "PENDING_PAYMENT", expiresAt: { lt: now } },
          data: { status: "EXPIRED" },
        });
        results.ordersExpired = expiredOrders.count;

        // 4. Webhooks the sweeper could not recover → surface via AuditLog.
        const failing = await db.webhookEvent.count({
          where: { status: "FAILED", attempts: { gte: 3 } },
        });
        if (failing > 0) {
          await db.auditLog.create({
            data: {
              actorKind: "SYSTEM",
              action: "cron.webhooks.failing",
              entityType: "WebhookEvent",
              entityId: AGGREGATE_ENTITY_ID,
              changes: { create: [{ field: "count", after: String(failing) }] },
            },
          });
        }
        results.failingWebhooks = failing;

        // 5. Enterprise licenses past their end date → EXPIRED, one transaction each: what a licence
        //    paid for ends with it, and one failure does not hold back the rest.
        const expiredLicenses = await db.orgLicense.findMany({
          where: { status: "ACTIVE", endsAt: { lte: now } },
          select: { id: true },
        });
        for (const license of expiredLicenses) {
          try {
            await db.$transaction(
              async (tx) => {
                const expired = await tx.orgLicense.updateMany({
                  where: { id: license.id, status: "ACTIVE", endsAt: { lte: now } },
                  data: { status: "EXPIRED" },
                });
                if (expired.count !== 1) return;
                const ended = await endLicensedAccess(
                  tx,
                  { orgLicenseId: license.id },
                  "LICENSE_ENDED",
                );
                results.licensesExpired = (results.licensesExpired ?? 0) + 1;
                results.licensedGrantsRevoked =
                  (results.licensedGrantsRevoked ?? 0) + ended.grantsRevoked;
                results.licensedRunsWithdrawn =
                  (results.licensedRunsWithdrawn ?? 0) + ended.runsWithdrawn;
              },
              { timeout: 30_000, maxWait: 5_000 },
            );
          } catch (err) {
            Sentry.captureException(err, {
              tags: { cron: "daily-maintenance", step: "expire-licence" },
              extra: { licenseId: license.id },
            });
          }
        }

        // 6. Addresses and user agents behind old audit rows.
        results.auditContextsPurged = await purgeAuditRequestContext(now);

        // 7. Stuck report exports (after() cut short) → regenerate. Staleness
        //    is judged by updatedAt (last activity), not createdAt — an
        //    actively-running old report must not be re-entered; the claim
        //    inside generateReport is the second line of defense.
        const stuckReports = await db.reportExport.findMany({
          where: {
            status: { in: ["QUEUED", "RUNNING"] },
            updatedAt: { lt: new Date(now.getTime() - 15 * 60_000) },
          },
          take: 5,
          select: { id: true },
        });
        for (const r of stuckReports) {
          const { generateReport } = await import("@/lib/enterprise/reports");
          await generateReport(r.id).catch(() => undefined);
        }
        results.reportsRetried = stuckReports.length;

        // 8. License renewal horizon (30 days) → surface for CS follow-up.
        const renewalsDue = await db.orgLicense.count({
          where: {
            status: "ACTIVE",
            endsAt: { gte: now, lte: new Date(now.getTime() + 30 * 86400_000) },
          },
        });
        if (renewalsDue > 0) {
          await db.auditLog.create({
            data: {
              actorKind: "SYSTEM",
              action: "cron.licenses.renewals_due",
              entityType: "OrgLicense",
              entityId: AGGREGATE_ENTITY_ID,
              changes: { create: [{ field: "count", after: String(renewalsDue) }] },
            },
          });
        }
        results.renewalsDue = renewalsDue;

        return results;
      },
      {
        schedule: { type: "crontab", value: "0 0 * * *" },
        timezone: "Etc/UTC",
      },
    );

    return NextResponse.json({ ok: true, results });
  } catch (err) {
    Sentry.captureException(err, { tags: { cron: "daily-maintenance" } });
    return NextResponse.json({ error: "maintenance failed" }, { status: 500 });
  }
}

export const GET = maintenance;
