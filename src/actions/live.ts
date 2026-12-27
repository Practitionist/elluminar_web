"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { LiveSession, Prisma } from "@/generated/prisma/client";
import { type NearChange, tellClassChange } from "@/lib/class-changes";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { optionalMeetingLinkSchema } from "@/lib/meeting-link";
import { notify } from "@/lib/notices";
import { sendChangeNow } from "@/lib/reminders";
import { ActionError, tenantActionClient } from "@/lib/safe-action";
import { slugSchema } from "@/lib/validation/tenant";

export const scheduleLiveSession = tenantActionClient("students.teach")
  .inputSchema(
    z.object({
      tenantSlug: slugSchema,
      cohortId: z.uuid(),
      title: z.string().min(2).max(160),
      scheduledStartAt: z.coerce.date(),
      durationMin: z.number().int().min(15).max(480).default(90),
      joinUrl: optionalMeetingLinkSchema,
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const cohort = await db.cohort.findFirst({
      where: { id: parsedInput.cohortId, organizationId: ctx.tenant.id },
      include: { course: { include: { product: true } } },
    });
    if (!cohort) {
      throw new ActionError("Cohort not found.");
    }

    if (!parsedInput.joinUrl) {
      throw new ActionError("Add the meeting link students will join with.");
    }
    const { joinUrl } = parsedInput;
    const session = await db.$transaction(async (tx) => {
      // Waits for a cancelling of the cohort, and is then refused, so that no class is planned after it.
      const [held] = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT "status"::text AS "status" FROM "cohorts" WHERE "id" = ${cohort.id}::uuid FOR SHARE`;
      if (held?.status === "CANCELLED") {
        throw new ActionError("This cohort was cancelled, so no class can be planned in it.");
      }
      return tx.liveSession.create({
        data: {
          organizationId: ctx.tenant.id,
          purpose: "COHORT_CLASS",
          courseId: cohort.courseId,
          cohortId: cohort.id,
          title: parsedInput.title,
          scheduledStartAt: parsedInput.scheduledStartAt,
          scheduledEndAt: new Date(
            parsedInput.scheduledStartAt.getTime() + parsedInput.durationMin * 60_000,
          ),
          provider: "EXTERNAL_LINK",
          joinUrl,
          hostId: ctx.session.user.id,
        },
      });
    });

    // Notify enrolled learners (in-app; email fan-out arrives with Novu, issue old#10).
    const enrollments = await db.enrollment.findMany({
      where: { cohortId: cohort.id, ...accessGrantingEnrollmentWhere() },
      select: { userId: true },
    });
    if (enrollments.length > 0) {
      await notify(db, enrollments.map((e) => ({
        userId: e.userId,
        kind: "class-change",
        startsAt: parsedInput.scheduledStartAt,
        category: "LIVE",
        title: `Live class scheduled: ${parsedInput.title}`,
        body: `${cohort.course.product.title} · ${formatIstDateTime(parsedInput.scheduledStartAt)}`,
        actionUrl: "/learn",
      })));
    }

    revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { liveSessionId: session.id };
  });

/** A class of this studio that has not ended or been cancelled. */
const upcomingClassWhere = (id: string, organizationId: string, now: Date) =>
  ({
    id,
    organizationId,
    purpose: "COHORT_CLASS",
    status: "SCHEDULED",
    scheduledEndAt: { gt: now },
  }) as const;

const CLASS_GONE = "Only a class that is scheduled and hasn't ended can be changed.";

/** When a class begins, or ends if it is going on: until then its students need to hear of a change. */
const nextMoment = (session: LiveSession) =>
  session.scheduledStartAt > new Date() ? session.scheduledStartAt : session.scheduledEndAt;

async function notifyCohort(
  tx: Prisma.TransactionClient,
  { id, cohortId }: LiveSession,
  startsAt: Date,
  title: string,
  body: string,
): Promise<NearChange | null> {
  if (!cohortId) return null;
  const enrollments = await tx.enrollment.findMany({
    where: { cohortId, ...accessGrantingEnrollmentWhere() },
    select: { userId: true },
  });
  return tellClassChange(tx, { id, startsAt }, enrollments.map((e) => ({
    userId: e.userId,
    category: "LIVE" as const,
    title,
    body,
    actionUrl: "/learn",
  })));
}

/** Moves a class, keeping its length and link. */
export const rescheduleLiveSession = tenantActionClient("students.teach")
  .inputSchema(
    z.object({ tenantSlug: slugSchema, liveSessionId: z.uuid(), scheduledStartAt: z.coerce.date() }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { liveSessionId, scheduledStartAt } = parsedInput;
    const now = new Date();
    if (scheduledStartAt <= now) throw new ActionError("Choose a time in the future.");

    const change = await db.$transaction(async (tx) => {
      const where = upcomingClassWhere(liveSessionId, ctx.tenant.id, now);
      const session = await tx.liveSession.findFirst({ where });
      if (!session) throw new ActionError(CLASS_GONE);
      // The room at the provider would keep the old time.
      if (session.provider !== "EXTERNAL_LINK") {
        throw new ActionError("This class can't be moved. Cancel it and schedule a new one.");
      }
      const moved = await tx.liveSession.updateMany({
        where: { ...where, scheduledStartAt: session.scheduledStartAt },
        data: {
          scheduledStartAt,
          scheduledEndAt: new Date(
            scheduledStartAt.getTime() +
              (session.scheduledEndAt.getTime() - session.scheduledStartAt.getTime()),
          ),
        },
      });
      if (moved.count !== 1) throw new ActionError("The class changed meanwhile. Reload and retry.");
      return notifyCohort(
        tx,
        session,
        // Whoever would come at the old time must hear of it before that.
        scheduledStartAt < session.scheduledStartAt || session.scheduledStartAt <= now
          ? scheduledStartAt
          : session.scheduledStartAt,
        `Live class moved: ${session.title}`,
        `Now ${formatIstDateTime(scheduledStartAt)}, not ${formatIstDateTime(session.scheduledStartAt)}. If you added it to your calendar, add it again.`,
      );
    });
    sendChangeNow(change);

    revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { ok: true };
  });

export const cancelLiveSession = tenantActionClient("students.teach")
  .inputSchema(z.object({ tenantSlug: slugSchema, liveSessionId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const change = await db.$transaction(async (tx) => {
      const where = upcomingClassWhere(parsedInput.liveSessionId, ctx.tenant.id, new Date());
      const cancelled = await tx.liveSession.updateMany({ where, data: { status: "CANCELLED" } });
      if (cancelled.count !== 1) throw new ActionError(CLASS_GONE);
      const session = await tx.liveSession.findUniqueOrThrow({
        where: { id: parsedInput.liveSessionId },
      });
      return notifyCohort(
        tx,
        session,
        nextMoment(session),
        `Live class cancelled: ${session.title}`,
        `The class on ${formatIstDateTime(session.scheduledStartAt)} won't happen. If you added it to your calendar, remove it there.`,
      );
    });
    sendChangeNow(change);

    revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { ok: true };
  });

/** Gives a class a meeting link, or replaces it. */
export const setLiveSessionLink = tenantActionClient("students.teach")
  .inputSchema(
    z.object({ tenantSlug: slugSchema, liveSessionId: z.uuid(), joinUrl: optionalMeetingLinkSchema }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { liveSessionId, joinUrl } = parsedInput;
    if (!joinUrl) throw new ActionError("Add the meeting link students will join with.");

    const change = await db.$transaction(async (tx) => {
      const where = upcomingClassWhere(liveSessionId, ctx.tenant.id, new Date());
      const changed = await tx.liveSession.updateMany({
        where,
        data: { joinUrl, provider: "EXTERNAL_LINK" },
      });
      if (changed.count !== 1) throw new ActionError(CLASS_GONE);
      const session = await tx.liveSession.findUniqueOrThrow({ where: { id: liveSessionId } });
      return notifyCohort(
        tx,
        session,
        nextMoment(session),
        `Meeting link updated: ${session.title}`,
        `Join from your Elluminar classes on ${formatIstDateTime(session.scheduledStartAt)}.`,
      );
    });
    sendChangeNow(change);

    revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { ok: true };
  });
