import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ChatSide } from "@/generated/prisma/enums";
import { rolesWith } from "@/lib/auth/permissions";
import type { ChatRef } from "@/lib/chat/provider";
import { db } from "@/lib/db";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { STARTED_RUN_STATUSES, WORKING_MENTOR_STATUSES } from "@/lib/learning/project-runs";
import { currentVerdictWhere } from "@/lib/learning/verdict";

export type ChatPerson = { userId: string; name: string; side: ChatSide };
export type DesiredChat = {
  kind: ChatRef["kind"];
  organizationId: string;
  organizationSlug: string;
  /** The project run or the cohort. */
  subjectId: string;
  title: string;
  /** False: its members can read it, and nobody can write. */
  open: boolean;
  people: ChatPerson[];
  /** Our row for it. Null until the first sync. */
  row: {
    id: string;
    readyAt: Date | null;
    closedAt: Date | null;
    checkedAt: Date | null;
    members: Array<{ userId: string; side: ChatSide }>;
  } | null;
};

/** One chat, everything one person or one course touches, or all of them. */
export type ChatScope =
  | { chatId: string }
  | { projectRunId: string }
  | { cohortId: string }
  | { courseId: string }
  | { userId: string }
  | { all: true };

const reachable = { erasedAt: null, banned: false };
const person = { select: { id: true, name: true, erasedAt: true, banned: true } } as const;
const row = {
  select: {
    id: true,
    readyAt: true,
    closedAt: true,
    checkedAt: true,
    members: { where: { leftAt: null }, select: { userId: true, side: true } },
  },
} as const;
const organization = { select: { slug: true, status: true, sellStatus: true } } as const;

/** A studio that is switched off keeps its chats readable, and nobody writes in them. */
const isWorking = (o: { status: string; sellStatus: string }) =>
  !["SUSPENDED", "CLOSED"].includes(o.status) && o.sellStatus !== "SUSPENDED";

/**
 * Who belongs in which chat, and whether they can write: the only place that decides it. Pages, tokens, the provider's
 * list and emails all follow this.
 *
 *  - Project: its student and its current mentor, from the day a mentor is assigned until the result. After the result,
 *    a refund or a withdrawal it can still be read by whoever is left.
 *  - Cohort: every student whose access is live, and the course's instructors who are still on the studio's team.
 *    It can be read, not written in, once the cohort is over.
 *
 * Whether a course or project is still on sale is not asked: the people who have it keep it.
 * Staff of a college or company are in none, whatever they pay for: their role there is not asked about.
 */
export async function desiredChats(scope: ChatScope, now = new Date()): Promise<DesiredChat[]> {
  const [runs, cohorts] = await Promise.all([projectChats(scope), cohortChats(scope, now)]);
  return [...runs, ...cohorts];
}

function runScope(scope: ChatScope): Prisma.ProjectRunWhereInput | null {
  if ("chatId" in scope) return { chat: { id: scope.chatId } };
  if ("projectRunId" in scope) return { id: scope.projectRunId };
  if ("userId" in scope) {
    const { userId } = scope;
    return {
      OR: [
        { userId },
        { mentorAssignments: { some: { mentorProfile: { userId } } } },
        { chat: { members: { some: { userId, leftAt: null } } } },
      ],
    };
  }
  return "cohortId" in scope || "courseId" in scope ? null : {};
}

async function projectChats(scope: ChatScope): Promise<DesiredChat[]> {
  const inScope = runScope(scope);
  if (!inScope) return [];
  const runs = await db.projectRun.findMany({
    where: {
      AND: [inScope, { OR: [{ status: { in: STARTED_RUN_STATUSES } }, { chat: { isNot: null } }] }],
    },
    select: {
      id: true,
      status: true,
      sellerOrganizationId: true,
      sellerOrganization: organization,
      project: { select: { product: { select: { title: true } } } },
      user: person,
      mentorAssignments: {
        where: {
          role: "PRIMARY",
          unassignedAt: null,
          mentorProfile: { status: { in: WORKING_MENTOR_STATUSES }, user: reachable },
        },
        select: { mentorProfile: { select: { user: person } } },
      },
      // The marking an appeal is about. Somebody else marks the work again, without seeing what was said about it.
      projectReviews: {
        where: { ...currentVerdictWhere("MENTOR_FINAL"), appeal: { status: "ACCEPTED" } },
        select: { id: true },
        take: 1,
      },
      chat: row,
    },
  });
  return runs.map((run) => {
    const student = run.user.erasedAt || run.user.banned ? [] : [run.user];
    const started = (STARTED_RUN_STATUSES as string[]).includes(run.status);
    const markedAgain = started && run.projectReviews.length > 0;
    const mentors = markedAgain ? [] : run.mentorAssignments.map((a) => a.mentorProfile.user);
    return {
      kind: "PROJECT",
      organizationId: run.sellerOrganizationId,
      organizationSlug: run.sellerOrganization.slug,
      subjectId: run.id,
      title: run.project.product.title,
      open: started && !markedAgain && isWorking(run.sellerOrganization),
      people: [
        ...student.map((u) => ({ userId: u.id, name: u.name, side: "STUDENT" as const })),
        ...mentors.map((u) => ({ userId: u.id, name: u.name, side: "TEAM" as const })),
      ],
      row: run.chat,
    };
  });
}

function cohortScope(scope: ChatScope): Prisma.CohortWhereInput | null {
  if ("chatId" in scope) return { chat: { id: scope.chatId } };
  if ("cohortId" in scope) return { id: scope.cohortId };
  if ("courseId" in scope) return { courseId: scope.courseId };
  if ("userId" in scope) {
    const { userId } = scope;
    return {
      OR: [
        { enrollments: { some: { userId } } },
        { course: { instructors: { some: { userId } } } },
        { chat: { members: { some: { userId, leftAt: null } } } },
      ],
    };
  }
  return "projectRunId" in scope ? null : {};
}

async function cohortChats(scope: ChatScope, now: Date): Promise<DesiredChat[]> {
  const inScope = cohortScope(scope);
  if (!inScope) return [];
  const cohorts = await db.cohort.findMany({
    where: {
      AND: [
        inScope,
        {
          OR: [
            { status: { in: ["OPEN", "RUNNING"] }, enrollments: { some: accessGrantingEnrollmentWhere(now) } },
            { chat: { isNot: null } },
          ],
        },
      ],
    },
    select: {
      id: true,
      name: true,
      status: true,
      endsAt: true,
      organizationId: true,
      organization,
      course: {
        select: { product: { select: { title: true } }, instructors: {
            where: {
              membership: {
                status: "ACTIVE",
                role: { in: rolesWith("students.teach") },
                user: reachable,
              },
            },
            select: { membership: { select: { user: person } } },
          } },
      },
      enrollments: {
        where: { user: reachable, ...accessGrantingEnrollmentWhere(now) },
        select: { user: person },
      },
      chat: row,
    },
  });
  return cohorts.map((cohort) => {
    const people = new Map<string, ChatPerson>();
    for (const { user } of cohort.enrollments) {
      people.set(user.id, { userId: user.id, name: user.name, side: "STUDENT" });
    }
    // An instructor who also bought a seat is there as an instructor.
    for (const { membership } of cohort.course.instructors) {
      const { user } = membership;
      people.set(user.id, { userId: user.id, name: user.name, side: "TEAM" });
    }
    const running =
      ["OPEN", "RUNNING"].includes(cohort.status) && (!cohort.endsAt || cohort.endsAt > now);
    return {
      kind: "COHORT",
      organizationId: cohort.organizationId,
      organizationSlug: cohort.organization.slug,
      subjectId: cohort.id,
      title: `${cohort.course.product.title} · ${cohort.name}`,
      open: running && isWorking(cohort.organization),
      people: [...people.values()],
      row: cohort.chat,
    };
  });
}
