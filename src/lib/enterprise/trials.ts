import "server-only";

import { rolesWith } from "@/lib/auth/permissions";
import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { getPlatformSettings } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { APPROVED_BUYER } from "@/lib/auth/tenant-access";
import { requireContractItems } from "@/lib/enterprise/contract-items";
import { enrollSeatsInProgramGroup, SeatEnrolledElsewhereError } from "@/lib/enterprise/fanout";
import { activateSeatsOnLicense, importRosterRows } from "@/lib/enterprise/roster";
import { formatIstDate, istDay, istDayStart } from "@/lib/ist";
import { noticeKey, notifyOnce } from "@/lib/notices";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError } from "@/lib/safe-action";

import type { Prisma } from "@/generated/prisma/client";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * Free trials: a licence of basis TRIAL, made by staff, that gives a college what a paid one would, for a few
 * students and a short time. It has no value, so no proforma, payment, invoice or ledger entry can come of it;
 * mentors are paid as always, by us. A sale is a new contract (ADR 0025).
 */

export type NewTrial = {
  organizationId: string;
  kind: "CATALOG" | "PROGRAM";
  programId?: string;
  courseIds: string[];
  seats: number;
  endsAt: Date;
};

/** Why these numbers are not allowed, or null. The limits are settings, so that a typing error stays cheap. */
export function trialLimitBlocker(
  trial: { seats: number; endsAt: Date },
  limits: { trialMaxStudents: number; trialMaxDays: number },
  now: Date,
): string | null {
  if (trial.seats > limits.trialMaxStudents) {
    return `A free trial can have at most ${limits.trialMaxStudents} students. The limit is under Company details.`;
  }
  const days = istDay(trial.endsAt) - istDay(now);
  if (days < 1) return "A free trial must end after today.";
  if (days > limits.trialMaxDays) {
    return `A free trial can last at most ${limits.trialMaxDays} days. The limit is under Company details.`;
  }
  return null;
}

/** Starts at once. The caller writes the audit row. */
export async function createTrial(tx: Prisma.TransactionClient, trial: NewTrial, now = new Date()) {
  const blocker = trialLimitBlocker(trial, await getPlatformSettings(), now);
  if (blocker) throw new ActionError(blocker);
  const { organizationId, kind, programId, seats, endsAt } = trial;
  const organization = await tx.organization.findFirst({
    where: { id: organizationId, ...APPROVED_BUYER },
    select: { id: true },
  });
  if (!organization) throw new ActionError("Pick an approved college or company.");
  const courseIds = kind === "CATALOG" ? [...new Set(trial.courseIds)] : [];
  if (kind === "PROGRAM") {
    const program = await tx.program.count({ where: { id: programId, organizationId } });
    if (program !== 1) throw new ActionError("Program not found in this organisation.");
  } else if (
    courseIds.length === 0 ||
    (await tx.course.count({ where: { id: { in: courseIds }, product: LISTED_WHERE } })) !==
      courseIds.length
  ) {
    throw new ActionError("One of the selected courses isn't available.");
  }
  await requireContractItems(tx, {
    organizationId,
    programId: kind === "PROGRAM" ? programId : null,
    courseIds,
  });
  return tx.license
    .create({
      data: {
        organizationId,
        kind,
        basis: "TRIAL",
        programId: kind === "PROGRAM" ? programId : null,
        seats,
        startsAt: now,
        endsAt,
        status: "ACTIVE",
        activatedAt: now,
        scopeItems: { create: courseIds.map((courseId) => ({ courseId })) },
      },
    })
    .catch((err: unknown) => {
      if (isUniqueViolationOn(err, "organizationId")) {
        throw new ActionError("This organisation already has a free trial running.");
      }
      throw err;
    });
}

/**
 * Gives everyone on a trial a seat on the contract that follows it. Members take theirs up at once and stay in their
 * groups, where the contract, which ends later, takes over their access and unfinished projects. Safe to repeat; do it
 * before the trial ends, because unfinished projects are withdrawn then.
 */
export async function moveTrialStudents(input: { trialId: string; licenseId: string }) {
  const trial = await db.license.findFirst({
    where: { id: input.trialId, basis: "TRIAL" },
    select: { organizationId: true, kind: true, programId: true, endsAt: true },
  });
  if (!trial) throw new ActionError("Free trial not found.");
  const { organizationId } = trial;
  const contract = await db.license.findFirst({
    where: {
      id: input.licenseId,
      organizationId,
      basis: "PAID",
      status: "ACTIVE",
      kind: trial.kind,
      programId: trial.programId,
      startsAt: { lte: new Date() },
      endsAt: { gt: trial.endsAt },
    },
    select: { id: true },
  });
  if (!contract) {
    throw new ActionError(
      "Pick a running contract of the same organisation for the same program or for courses, which ends after the trial.",
    );
  }
  const seats = await db.licenseSeat.findMany({
    where: { licenseId: input.trialId, organizationId, status: { not: "REVOKED" } },
    orderBy: { assignedAt: "asc" },
    select: {
      inviteEmail: true,
      user: { select: { email: true } },
      programEnrollments: {
        where: { status: { not: "DROPPED" } },
        select: { programGroupId: true, userId: true },
      },
    },
  });
  const emails = new Set(seats.flatMap((s) => s.user?.email ?? s.inviteEmail ?? []));
  const imported = await importRosterRows(
    organizationId,
    contract.id,
    [...emails].map((email) => ({ email: email.toLowerCase() })),
  );
  await activateSeatsOnLicense(contract.id);

  /** People whose new seat already sits in another group of the program: a person decides where they belong. */
  const inAnotherGroup: string[] = [];
  const groups = new Map<string, string[]>();
  for (const { programGroupId, userId } of seats.flatMap((s) => s.programEnrollments)) {
    groups.set(programGroupId, [...(groups.get(programGroupId) ?? []), userId]);
  }
  for (const [programGroupId, userIds] of groups) {
    const theirs = await db.licenseSeat.findMany({
      where: { licenseId: contract.id, userId: { in: userIds }, status: "ACTIVATED" },
      select: { id: true, userId: true, user: { select: { name: true, email: true } } },
    });
    const enrol = (left: typeof theirs) =>
      enrollSeatsInProgramGroup({
        programGroupId,
        seats: left.flatMap(({ id, userId }) => (userId ? [{ id, userId }] : [])),
      });
    if (theirs.length === 0) continue;
    try {
      await enrol(theirs);
    } catch (err) {
      if (!(err instanceof SeatEnrolledElsewhereError)) throw err;
      const elsewhere = new Set(err.seatIds);
      for (const { id, user } of theirs) {
        if (elsewhere.has(id) && user) inAnotherGroup.push(`${user.name} (${user.email})`);
      }
      const rest = theirs.filter(({ id }) => !elsewhere.has(id));
      if (rest.length > 0) await enrol(rest);
    }
  }
  return {
    organizationId,
    moved: imported.invited.length,
    alreadyThere: imported.alreadySeated.length,
    notMoved: imported.rejected.length,
    inAnotherGroup,
  };
}

/** Everyone first hears that a trial ends this many days before it, and again the day before. */
const TRIAL_NOTICE_DAYS = 7;

export async function remindAboutTrialEnds(now = new Date(), until: Until = Infinity) {
  const today = istDay(now);
  const trials = await db.license.findMany({
    where: {
      basis: "TRIAL",
      status: "ACTIVE",
      endsAt: { gte: istDayStart(today + 1), lt: istDayStart(today + TRIAL_NOTICE_DAYS + 1) },
    },
    select: {
      id: true,
      endsAt: true,
      organizationId: true,
      seatsAssigned: { where: { status: "ACTIVATED" }, select: { userId: true } },
      organization: {
        select: {
          slug: true,
          displayName: true,
          memberships: {
            where: { status: "ACTIVE", role: { in: rolesWith("contracts.request") } },
            select: { userId: true },
          },
        },
      },
    },
  });
  let trialEndNotices = 0;
  for (const { id, organizationId, endsAt, seatsAssigned, organization } of trials) {
    if (timeIsUp(until)) break;
    // Whoever has a seat on a contract that goes on longer loses nothing that they need to hear about.
    const goingOn = await db.licenseSeat.findMany({
      where: {
        organizationId,
        status: "ACTIVATED",
        license: {
          basis: "PAID",
          status: "ACTIVE",
          startsAt: { lte: now },
          endsAt: { gt: endsAt },
        },
      },
      select: { userId: true },
    });
    const staying = new Set(goingOn.map((s) => s.userId));
    const day = formatIstDate(endsAt);
    const when = istDay(endsAt) === today + 1 ? "tomorrow" : "soon";
    trialEndNotices += await notifyOnce([
      ...seatsAssigned.flatMap(({ userId }) =>
        userId && !staying.has(userId)
          ? {
              userId,
              kind: "project-change" as const,
              category: "PROJECT" as const,
              title: `Your free trial ends ${when}`,
              body: `What ${organization.displayName} opened for you in its free trial ends after ${day}. Projects you have not finished are withdrawn then. Finished projects and certificates stay yours.`,
              actionUrl: "/learn/org",
              dedupeKey: noticeKey("trial-ends-learner", id, endsAt, when),
            }
          : [],
      ),
      ...organization.memberships.map(({ userId }) => ({
        userId,
        kind: "project-change" as const,
        category: "BILLING" as const,
        title: `The free trial of ${organization.displayName} ends ${when}`,
        body: `It ends after ${day}. Your people then lose its courses, and unfinished projects are withdrawn. Finished projects and certificates stay. To go on without a break, agree a contract with us before that day.`,
        actionUrl: `/org/${organization.slug}/licenses/${id}`,
        dedupeKey: noticeKey("trial-ends-organization", id, endsAt, when),
      })),
    ]);
  }
  return { trialEndNotices };
}
