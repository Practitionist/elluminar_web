import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { rolesWith } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import type { NewReminder } from "@/lib/email/outbox";
import { titleForEmail } from "@/lib/names";
import { notify } from "@/lib/notices";

/** Tells the teachers of a course about new questions and homework: at once in the app, and once a day by email for who wants it. */

type Tx = Prisma.TransactionClient;
const DAY = 86_400_000;

const onTeam = { status: "ACTIVE", role: { in: rolesWith("students.teach") } } satisfies Prisma.MembershipWhereInput;

const teachersSelect = {
  organization: { select: { slug: true, memberships: { where: onTeam, select: { userId: true } } } },
  instructors: { where: { membership: onTeam }, select: { userId: true } },
  product: { select: { title: true } },
} satisfies Prisma.CourseSelect;

/** Its instructors who are on the studio's team. A course that names none: everybody on the team who may teach. */
const teachersOf = (course: Prisma.CourseGetPayload<{ select: typeof teachersSelect }>) =>
  (course.instructors.length > 0 ? course.instructors : course.organization.memberships).map((t) => t.userId);

/** Whether this person may read and answer in the course without being enrolled. */
export const teachesCourse = async (userId: string, courseId: string): Promise<boolean> =>
  (await db.course.count({
    where: { id: courseId, organization: { memberships: { some: { userId, ...onTeam } } } },
  })) > 0;

type News =
  | { what: "question"; threadId: string; title: string }
  | { what: "homework"; lessonId: string; submissionId: string; title: string };

/** In the transaction that stores the question or the homework. Names no student. */
export async function tellTeachers(tx: Tx, about: { courseId: string; studentId: string }, news: News): Promise<void> {
  const { courseId, studentId } = about;
  const course = await tx.course.findUniqueOrThrow({ where: { id: courseId }, select: teachersSelect });
  let teachers = teachersOf(course).filter((id) => id !== studentId);
  if (news.what === "question") {
    await notify(
      tx,
      teachers.map((userId) => ({
        userId,
        kind: "teaching" as const,
        category: "DISCUSSION" as const,
        title: `New question in ${course.product.title}`,
        body: news.title,
        actionUrl: `/learn/courses/${courseId}/discussions/${news.threadId}`,
        dedupeKey: `question:${news.threadId}`,
      })),
    );
    return;
  }
  // A whole class hands in the same homework. One notice is enough until it is read.
  const known = `homework:${news.lessonId}:`;
  const unread = await tx.notification.findMany({
    where: { userId: { in: teachers }, readAt: null, dedupeKey: { startsWith: known } },
    select: { userId: true },
  });
  teachers = teachers.filter((id) => !unread.some((n) => n.userId === id));
  await notify(
    tx,
    teachers.map((userId) => ({
      userId,
      kind: "teaching" as const,
      category: "GRADING" as const,
      title: `Homework was handed in: ${news.title}`,
      body: `${course.product.title}. The grading page lists all that waits for you.`,
      actionUrl: `/studio/${course.organization.slug}/grading`,
      dedupeKey: `${known}${news.submissionId}`,
    })),
  );
}

/**
 * One email a day for each course, about what came in the 24 hours before the window opens and still waits for an answer.
 * Only for teachers who switched it on.
 */
export async function courseNews(
  window: { dueAt: Date; usefulUntil: Date },
  only?: { aboutId: string; userId?: string },
): Promise<NewReminder[]> {
  const wanted = await db.noticePreference.findMany({
    where: { kind: "teaching", channel: "EMAIL", enabled: true, userId: only?.userId },
    select: { userId: true },
  });
  if (wanted.length === 0) return [];
  const since = { gte: new Date(window.dueAt.getTime() - DAY), lt: window.dueAt };
  const question = { scopeType: "COURSE", status: "OPEN", replyCount: 0, createdAt: since } as const;
  const homework = { status: "SUBMITTED", submittedAt: since } as const;
  const courses = await db.course.findMany({
    where: {
      id: only?.aboutId,
      organization: { memberships: { some: { userId: { in: wanted.map((w) => w.userId) }, ...onTeam } } },
      OR: [
        { discussionThreads: { some: question } },
        { lessons: { some: { assignment: { is: { submissions: { some: homework } } } } } },
      ],
    },
    orderBy: { id: "asc" },
    select: {
      id: true,
      ...teachersSelect,
      _count: { select: { discussionThreads: { where: question } } },
    },
  });
  const news: NewReminder[] = [];
  for (const course of courses) {
    const teachers = teachersOf(course).filter((id) => wanted.some((w) => w.userId === id));
    if (teachers.length === 0) continue;
    const questions = course._count.discussionThreads;
    const handedIn = await db.assignmentSubmission.count({
      where: { ...homework, assignment: { lesson: { courseId: course.id } } },
    });
    const title = titleForEmail(course.product.title);
    const app = env.NEXT_PUBLIC_APP_URL;
    const text = [
      `This came in for “${title}” in the last day and still waits:`,
      ...(questions > 0 ? [`Questions without an answer: ${questions}\n${app}/learn/courses/${course.id}/discussions`] : []),
      ...(handedIn > 0 ? [`Homework to grade: ${handedIn}\n${app}/studio/${course.organization.slug}/grading`] : []),
    ].join("\n\n");
    news.push(
      ...teachers.map((userId) => ({
        aboutId: course.id,
        aboutAt: window.dueAt,
        userId,
        ...window,
        subject: `New in your course: ${title}`,
        text,
      })),
    );
  }
  return news;
}
