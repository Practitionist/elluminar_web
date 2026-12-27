import "server-only";

import {
  issueProjectCredential,
  reissueCourseCredentialAfterRepurchase,
} from "@/lib/credentials/issue";
import { REFUND_REVOKE_REASON } from "@/lib/credentials/revoke";
import { db } from "@/lib/db";
import { liveGrantWhere } from "@/lib/learning/enrollment";
import { DAY_MS } from "@/lib/learning/project-runs";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/** Enough for any real day; the oldest go first, and the rest wait for tomorrow. */
const BATCH = 100;

/**
 * Passed projects without their credential: the verdict commits first, so issuing can fail after it.
 * `issueProjectCredential` is idempotent. A credential that was revoked counts as issued, because only a
 * person decides to replace one. A project still missing its credential after a day has failed more
 * than once, so staff are told.
 */
export async function issueMissingProjectCredentials(now = new Date(), until: Until = Infinity) {
  const runs = await db.projectRun.findMany({
    where: {
      status: "PASSED",
      credentials: { none: {} },
      // Somebody who left may have asked us to delete their certificates.
      user: { erasedAt: null },
    },
    orderBy: [{ completedAt: "asc" }, { id: "asc" }],
    take: BATCH,
    select: { id: true, completedAt: true },
  });
  const failures = createRunReporter("maintenance");
  let issued = 0;
  let failing = 0;
  for (const { id, completedAt } of runs) {
    if (timeIsUp(until)) break;
    try {
      if (await issueProjectCredential(id)) issued += 1;
    } catch (err) {
      const again = !completedAt || now.getTime() - completedAt.getTime() > DAY_MS;
      if (again) failing += 1;
      failures.add(
        "project-credential-failed",
        err,
        { projectRunId: id },
        again ? "error" : "warning",
      );
    }
  }
  failures.flush();
  if (failing > 0) {
    await notifyStaffDaily(
      "credentials-failing",
      {
        category: "CREDENTIAL",
        title: "Project credentials can't be issued",
        body: `Passed projects still without their credential after a day: ${failing}. The errors are in Sentry, area "maintenance".`,
        actionUrl: "/admin/projects",
      },
      now,
    );
  }
  return { projectCredentialsIssued: issued, projectCredentialsFailing: failing };
}

/**
 * Course certificates that a refund took away, of learners who have bought the course again or enrolled again for
 * free. Fulfilment gives them back after its commit, so that can fail, and a repeated enrolment finds the access
 * already there. `reissueCourseCredentialAfterRepurchase` decides and is safe to repeat.
 */
export async function restoreCourseCredentials(now = new Date(), until: Until = Infinity) {
  const enrollments = await db.enrollment.findMany({
    where: {
      completedAt: { not: null },
      course: { certificateEnabled: true },
      user: { erasedAt: null },
      grants: { some: { source: "PURCHASE", ...liveGrantWhere(now) } },
      credentials: {
        some: { kind: "COURSE", revokeReason: REFUND_REVOKE_REASON },
        none: {
          kind: "COURSE",
          OR: [{ revokedAt: null }, { revokeReason: null }, { revokeReason: { not: REFUND_REVOKE_REASON } }],
        },
      },
    },
    orderBy: { id: "asc" },
    take: BATCH,
    select: { id: true },
  });
  const failures = createRunReporter("maintenance");
  let restored = 0;
  let failing = 0;
  for (const { id } of enrollments) {
    if (timeIsUp(until)) break;
    try {
      if (await reissueCourseCredentialAfterRepurchase(id)) restored += 1;
    } catch (err) {
      failing += 1;
      failures.add("course-credential-failed", err, { enrollmentId: id }, "error");
    }
  }
  failures.flush();
  return { courseCredentialsRestored: restored, courseCredentialsFailing: failing };
}
