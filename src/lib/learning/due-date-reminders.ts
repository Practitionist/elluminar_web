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
  type DueCursor,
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
/** How many rows are read and told at a time. Everyone is reached, however many share a day. */
const NOTICE_PAGE = 500;

type Notice = { title: string; body: string };

export function studentNotice(
  run: Pick<RunWithWorkLeft, "dueAt" | "dueDateExtendedAt" | "project">,
  when: "soon" | "tomorrow" | "past",
): Notice {
  const name = `“${run.project.title}”`;
  const day = formatIstDate(run.dueAt);
  const extension = run.dueDateExtendedAt
    ? ""
    : ` If you need more time, you can add up to ${EXTENSION_DAYS} days once, on the project page.`;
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
export async function remindAboutDueDates(now = new Date(), pageSize = NOTICE_PAGE) {
  const today = istDay(now);
  const toStudent = (run: RunWithWorkLeft, when: "soon" | "tomorrow" | "past") => ({
    userId: run.user.id,
    category: "PROJECT" as const,
    actionUrl: `/learn/projects/${run.id}`,
    ...studentNotice(run, when),
  });
  const runsDue = (due: Prisma.DateTimeFilter) => (after?: DueCursor) =>
    loadRunsWithWorkLeft(now, { due, after }, pageSize);
  const ofRun = (run: RunWithWorkLeft) => ({ dueAt: run.dueAt, projectInstanceId: run.id });
  let dueDateNotices = 0;
  for await (const runs of pages(
    runsDue({ gte: istDayStart(today + 1), lt: istDayStart(today + FIRST_REMINDER_DAYS + 1) }),
    ofRun,
    pageSize,
  )) {
    dueDateNotices += await notifyOnce(
      runs.map((run) => toStudent(run, istDay(run.dueAt) === today + 1 ? "tomorrow" : "soon")),
    );
  }
  for await (const runs of pages(
    runsDue({ gte: istDayStart(today - OVERDUE_NOTICE_DAYS), lt: istDayStart(today) }),
    ofRun,
    pageSize,
  )) {
    dueDateNotices += await notifyOnce(runs.map((run) => toStudent(run, "past")));
  }
  for await (const reviews of pages(
    (after) => loadOwedReviews(now, { due: dayFromToday(now, 1), after }, pageSize),
    (owed) => owed,
    pageSize,
  )) {
    dueDateNotices += await notifyOnce(
      reviews.map((owed) => ({
        userId: owed.mentor.id,
        category: "MENTOR" as const,
        actionUrl: `/mentor/instances/${owed.projectInstanceId}`,
        ...mentorNotice(owed),
      })),
    );
  }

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

/** Reads a list to its end, page by page, from the last row of the page before. */
export async function* pages<T>(
  load: (after?: DueCursor) => Promise<T[]>,
  cursorOf: (row: T) => DueCursor,
  pageSize: number,
): AsyncGenerator<T[]> {
  let after: DueCursor | undefined;
  for (;;) {
    const rows = await load(after);
    if (rows.length > 0) yield rows;
    if (rows.length < pageSize) return;
    after = cursorOf(rows.at(-1)!);
  }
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
export async function notifyOnce(notices: Prisma.NotificationCreateManyInput[]): Promise<number> {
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
