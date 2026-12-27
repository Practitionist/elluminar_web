import "server-only";

import { issueProjectCredential } from "@/lib/credentials/issue";
import { db } from "@/lib/db";
import { DAY_MS } from "@/lib/learning/project-runs";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";

/** Enough for any real day; the oldest go first, and the rest wait for tomorrow. */
const BATCH = 100;

/**
 * Passed projects without their credential: the verdict commits first, so issuing can fail after it.
 * `issueProjectCredential` is idempotent. A credential that was revoked counts as issued, because only a
 * person decides to replace one. A project still missing its credential after a day has failed more
 * than once, so staff are told.
 */
export async function issueMissingProjectCredentials(now = new Date()) {
  const runs = await db.projectRun.findMany({
    where: {
      status: "PASSED",
      credentials: { none: {} },
    },
    orderBy: [{ completedAt: "asc" }, { id: "asc" }],
    take: BATCH,
    select: { id: true, completedAt: true },
  });
  const failures = createRunReporter("maintenance");
  let issued = 0;
  let failing = 0;
  for (const { id, completedAt } of runs) {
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
