import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { formatIstDate, istDay, istDayStart } from "@/lib/ist";
import {
  CHANGE_MENTOR_AFTER_DAYS,
  countOwedReviews,
  countRunsWithWorkLeft,
  dayFromToday,
  EXTENSION_DAYS,
  loadOwedReviews,
  loadRunsWithWorkLeft,
  REVIEW_DUE_DAYS,
  reviewDaysLate,
  type OwedReview,
  type RunWithWorkLeft,
} from "@/lib/learning/due-dates";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";

/**
 * What a due date tells people. The words are here for both ways out: notifications from the daily job
 * (below) and email from the sweep (`src/lib/reminders.ts`). Each names the date it is about.
 */

/** A student first hears of a due date this many days before it. */
const FIRST_REMINDER_DAYS = 7;
/** A job that did not run catches up on an overdue project for this long. */
const OVERDUE_NOTICE_DAYS = 7;

type Notice = { title: string; body: string };

export function studentNotice(
  run: Pick<RunWithWorkLeft, "dueAt" | "dueDateExtendedAt" | "project">,
  when: "soon" | "tomorrow" | "past",
): Notice {
  const name = `“${run.project.title}”`;
  const day = formatIstDate(run.dueAt);
  const extension = run.dueDateExtendedAt
    ? ""
    : ` If you need more time, you can add ${EXTENSION_DAYS} days once, on the project page.`;
  if (when === "past") {
    return {
      title: "Your project is past its due date",
      body: `${name} was due on ${day}. You can still hand in work, but your mentor may now mark it as it is.${extension}`,
    };
  }
  return {
    title: when === "soon" ? "Your project is due soon" : "Your project is due tomorrow",
    body: `${name} is due on ${day}. Hand in the steps you have not finished.${extension}`,
  };
}

export const mentorNotice = (owed: Pick<OwedReview, "title" | "dueAt" | "what">): Notice => ({
  title: "A review is due tomorrow",
  body: `The student of “${owed.title}” is waiting for your ${owed.what}. It is due on ${formatIstDate(owed.dueAt)}. After that, their due date moves by the days they wait.`,
});

/** The daily look at due dates: students and mentors are reminded, and staff get one summary. */
export async function remindAboutDueDates(now = new Date()) {
  const today = istDay(now);
  const [dueSoon, justPast, reviewsTomorrow] = await Promise.all([
    loadRunsWithWorkLeft(now, {
      due: { gte: istDayStart(today + 1), lt: istDayStart(today + FIRST_REMINDER_DAYS + 1) },
    }),
    loadRunsWithWorkLeft(now, {
      due: { gte: istDayStart(today - OVERDUE_NOTICE_DAYS), lt: istDayStart(today) },
    }),
    loadOwedReviews(now, { due: dayFromToday(now, 1) }),
  ]);

  const toStudent = (run: RunWithWorkLeft, when: "soon" | "tomorrow" | "past") => ({
    userId: run.user.id,
    category: "PROJECT" as const,
    actionUrl: `/learn/projects/${run.id}`,
    ...studentNotice(run, when),
  });
  const dueDateNotices = await notifyOnce([
    ...dueSoon.map((run) => toStudent(run, istDay(run.dueAt) === today + 1 ? "tomorrow" : "soon")),
    ...justPast.map((run) => toStudent(run, "past")),
    ...reviewsTomorrow.map((owed) => ({
      userId: owed.mentor.id,
      category: "MENTOR" as const,
      actionUrl: `/mentor/instances/${owed.projectInstanceId}`,
      ...mentorNotice(owed),
    })),
  ]);

  const beforeToday = { due: { lt: istDayStart(today) } };
  const longestLate = CHANGE_MENTOR_AFTER_DAYS - REVIEW_DUE_DAYS - 1;
  const [reviewsLate, toChange, [longest], projectsPastDue] = await Promise.all([
    countOwedReviews(now, beforeToday),
    countOwedReviews(now, { due: { lt: istDayStart(today - longestLate) } }),
    loadOwedReviews(now, beforeToday, 1),
    countRunsWithWorkLeft(now, beforeToday),
  ]);
  const summary = staffSummary({
    reviewsLate,
    longestDays: longest ? reviewDaysLate(longest.dueAt, now) : 0,
    toChange,
    projectsPastDue,
  });
  if (summary) {
    await notifyStaffDaily({ category: "MENTOR", ...summary, actionUrl: "/admin/projects" }, now);
  }
  return { dueDateNotices, reviewsLate, projectsPastDue };
}

/** One notice for all of it, or null when nothing is late. */
export function staffSummary(late: {
  reviewsLate: number;
  longestDays: number;
  /** Late for so long that staff should change the mentor. */
  toChange: number;
  projectsPastDue: number;
}): Notice | null {
  const { reviewsLate, longestDays, toChange, projectsPastDue } = late;
  if (reviewsLate === 0 && projectsPastDue === 0) return null;
  const lines = [
    ...(reviewsLate > 0
      ? [
          `Reviews that took longer than ${REVIEW_DUE_DAYS} days: ${reviewsLate}. The longest is ${daysText(longestDays)} late.`,
        ]
      : []),
    ...(toChange > 0
      ? [`Waiting ${CHANGE_MENTOR_AFTER_DAYS} days or more: ${toChange}. Change the mentor.`]
      : []),
    ...(projectsPastDue > 0 ? [`Projects past their due date: ${projectsPastDue}.`] : []),
  ];
  return { title: "Late reviews and projects", body: lines.join(" ") };
}

export const daysText = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;

/**
 * Sends each notice once. The body names the date, so a date that moved is a new notice and a job that
 * runs twice is not.
 */
async function notifyOnce(notices: Prisma.NotificationCreateManyInput[]): Promise<number> {
  if (notices.length === 0) return 0;
  const key = (n: { userId: string; title: string; body?: string | null; actionUrl?: string | null }) =>
    [n.userId, n.title, n.actionUrl, n.body].join("\n");
  const sent = await db.notification.findMany({
    where: {
      userId: { in: notices.map((n) => n.userId) },
      title: { in: [...new Set(notices.map((n) => n.title))] },
    },
    select: { userId: true, title: true, body: true, actionUrl: true },
  });
  const known = new Set(sent.map(key));
  const { count } = await db.notification.createMany({
    data: notices.filter((n) => !known.has(key(n))),
  });
  return count;
}
