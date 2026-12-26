import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { vacancyOptionText } from "@/lib/learning/mentor-assignments";
import {
  DAY_MS,
  hasOpenRefund,
  isBeforeKickoff,
  lockRun,
  MENTOR_VACANCY_REFUND_DAYS,
  runStateSelect,
  VACANT_RUN_WHERE,
  vacancyIsOverdue,
  vacantSince,
} from "@/lib/learning/project-runs";
import { createRunReporter } from "@/lib/observability/throttled-capture";

const STAFF_TITLE = "Projects need a mentor";
/** A little under a day, so a schedule that drifts still reminds daily and a repeated run does not. */
const STAFF_REMINDER_GAP_MS = 20 * 3_600_000;

/** The audit row that says the learner was told, which keeps it to once per vacancy. */
const REFUND_OPENED = "project.mentor_vacancy.refund_opened";

/**
 * The daily look at runs in progress without a mentor. Staff get one reminder naming how many and
 * the longest wait; a learner who paid is told once, when the refund option opens.
 */
export async function remindAboutVacancies(now = new Date()) {
  const runs = await db.projectInstance.findMany({
    where: VACANT_RUN_WHERE,
    orderBy: { id: "asc" },
    select: { id: true, ...runStateSelect },
  });
  const waits = runs.flatMap((run) => {
    const since = vacantSince(run);
    return since ? [{ id: run.id, since }] : [];
  });
  const staffReminded = waits.length > 0 ? await remindStaff(waits, now) : 0;

  let refundOptionsOpened = 0;
  const failures = createRunReporter("maintenance");
  for (const { id, since } of waits) {
    if (!vacancyIsOverdue(since, now)) continue;
    try {
      if (await db.$transaction((tx) => announceRefundOption(tx, id, now)))
        refundOptionsOpened += 1;
    } catch (err) {
      failures.add("vacancy-notice-failed", err, { projectInstanceId: id });
    }
  }
  failures.flush();
  return { runsWithoutMentor: runs.length, staffReminded, refundOptionsOpened };
}

async function remindStaff(waits: Array<{ since: Date }>, now: Date): Promise<number> {
  const staff = await db.user.findMany({
    where: {
      role: "ADMIN",
      erasedAt: null,
      notifications: {
        none: {
          title: STAFF_TITLE,
          createdAt: { gt: new Date(now.getTime() - STAFF_REMINDER_GAP_MS) },
        },
      },
    },
    select: { id: true },
  });
  const longest = Math.max(...waits.map((w) => now.getTime() - w.since.getTime()));
  const days = Math.floor(longest / DAY_MS);
  const { count } = await db.notification.createMany({
    data: staff.map(({ id }) => ({
      userId: id,
      category: "MENTOR" as const,
      title: STAFF_TITLE,
      body: `In progress without a mentor: ${waits.length}. Longest wait: ${days} ${days === 1 ? "day" : "days"}. After ${MENTOR_VACANCY_REFUND_DAYS} days the learner may choose a full refund.`,
      actionUrl: "/admin/projects",
    })),
  });
  return count;
}

/** Everything is read again under the run's lock: a mentor may have been assigned meanwhile. */
async function announceRefundOption(
  tx: Prisma.TransactionClient,
  projectInstanceId: string,
  now: Date,
): Promise<boolean> {
  await lockRun(tx, projectInstanceId);
  const run = await tx.projectInstance.findUniqueOrThrow({
    where: { id: projectInstanceId },
    select: {
      ...runStateSelect,
      userId: true,
      organizationId: true,
      orderItemId: true,
      orderItem: { select: { totalMinor: true } },
      project: { select: { title: true } },
    },
  });
  const since = vacantSince(run);
  if (!since || !vacancyIsOverdue(since, now)) return false;
  // Nothing was paid: staff withdraw the run instead (`withdrawInstance`).
  if (!run.orderItem || run.orderItem.totalMinor <= 0n) return false;
  if (await hasOpenRefund(tx, run.orderItemId)) return false;
  const told = await tx.auditLog.count({
    where: {
      entityType: "ProjectInstance",
      entityId: projectInstanceId,
      action: REFUND_OPENED,
      createdAt: { gte: since },
    },
  });
  if (told > 0) return false;

  await tx.notification.create({
    data: {
      userId: run.userId,
      category: "PROJECT",
      title: "You can ask for a refund",
      body: `“${run.project.title}” has had no mentor for ${MENTOR_VACANCY_REFUND_DAYS} days. ${vacancyOptionText({ paid: true, beforeKickoff: isBeforeKickoff(run, now), since, now })}`,
      actionUrl: `/learn/projects/${projectInstanceId}`,
    },
  });
  await tx.auditLog.create({
    data: {
      actorKind: "SYSTEM",
      organizationId: run.organizationId,
      action: REFUND_OPENED,
      entityType: "ProjectInstance",
      entityId: projectInstanceId,
      changes: { create: [{ field: "vacantSince", after: since.toISOString() }] },
      // The job may run for a given moment; the notice belongs to it.
      createdAt: now,
    },
  });
  return true;
}
