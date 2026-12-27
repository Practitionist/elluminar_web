import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { vacancyOptionText } from "@/lib/learning/mentor-assignments";
import {
  hasOpenRefund,
  isBeforeKickoff,
  lockRun,
  MENTOR_VACANCY_REFUND_DAYS,
  runStateSelect,
  VACANT_RUN_WHERE,
  vacancyIsOverdue,
  vacantSince,
} from "@/lib/learning/project-runs";
import { notifyOnce } from "@/lib/notices";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/** The audit row that says the learner was told. */
const REFUND_OPENED = "project.mentor_vacancy.refund_opened";

/**
 * The daily look at runs in progress without a mentor: a learner who paid is told once, when the refund option opens. Staff
 * read how many wait in their daily notice (`src/lib/staff-work.ts`).
 */
export async function remindAboutVacancies(now = new Date(), until: Until = Infinity) {
  const runs = await db.projectRun.findMany({
    where: VACANT_RUN_WHERE,
    orderBy: { id: "asc" },
    select: { id: true, ...runStateSelect },
  });
  const waits = runs.flatMap((run) => {
    const since = vacantSince(run);
    return since ? [{ id: run.id, since }] : [];
  });

  let refundOptionsOpened = 0;
  const failures = createRunReporter("maintenance");
  for (const { id, since } of waits) {
    if (timeIsUp(until)) break;
    if (!vacancyIsOverdue(since, now)) continue;
    try {
      if (await db.$transaction((tx) => announceRefundOption(tx, id, now)))
        refundOptionsOpened += 1;
    } catch (err) {
      failures.add("vacancy-notice-failed", err, { projectRunId: id });
    }
  }
  failures.flush();
  return { runsWithoutMentor: runs.length, refundOptionsOpened };
}

/** Everything is read again under the run's lock: a mentor may have been assigned meanwhile. */
async function announceRefundOption(
  tx: Prisma.TransactionClient,
  projectRunId: string,
  now: Date,
): Promise<boolean> {
  await lockRun(tx, projectRunId);
  const run = await tx.projectRun.findUniqueOrThrow({
    where: { id: projectRunId },
    select: {
      ...runStateSelect,
      userId: true,
      sellerOrganizationId: true,
      orderItemId: true,
      orderItem: { select: { totalMinor: true } },
      project: { select: { product: { select: { title: true } } } },
    },
  });
  const since = vacantSince(run);
  if (!since || !vacancyIsOverdue(since, now)) return false;
  // Nothing was paid: staff withdraw the run instead (`withdrawRun`).
  if (!run.orderItem || run.orderItem.totalMinor <= 0n) return false;
  if (await hasOpenRefund(tx, run.orderItemId)) return false;
  // The start of the vacancy is in the key, so a later one is told again.
  const told = await notifyOnce(
    [
      {
        userId: run.userId,
        kind: "project-change",
        category: "PROJECT",
        title: "You can ask for a refund",
        body: `“${run.project.product.title}” has had no mentor for ${MENTOR_VACANCY_REFUND_DAYS} days. ${vacancyOptionText({ paid: true, beforeKickoff: isBeforeKickoff(run, now), since, now })}`,
        actionUrl: `/learn/projects/${projectRunId}`,
        dedupeKey: `refund-offer:${projectRunId}:${since.toISOString()}`,
      },
    ],
    tx,
  );
  if (told === 0) return false;
  await tx.auditLog.create({
    data: {
      actorKind: "SYSTEM",
      organizationId: run.sellerOrganizationId,
      action: REFUND_OPENED,
      entityType: "ProjectRun",
      entityId: projectRunId,
      changes: { create: [{ field: "vacantSince", after: since.toISOString() }] },
      // The job may run for a given moment; the notice belongs to it.
      createdAt: now,
    },
  });
  return true;
}
