import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { formatIstDate, istDay, istDayStart } from "@/lib/ist";
import {
  dayFromToday,
  EXTENSION_DAYS,
  loadOwedReviews,
  loadRunsWithWorkLeft,
  type DueCursor,
  type OwedReview,
  type RunWithWorkLeft,
} from "@/lib/learning/due-dates";
import { noticeKey, notifyOnce } from "@/lib/notices";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * What a due date tells people. The words are here for both ways out: notifications from the daily job
 * (below) and email from the sweep (`src/lib/reminders.ts`). Each names the date it is about, and so does the key of a
 * notification: only a date that moved makes a new one.
 */

/** A student first hears of a due date this many days before it. */
const FIRST_REMINDER_DAYS = 7;
/** A job that did not run catches up on an overdue project for this long. */
const OVERDUE_NOTICE_DAYS = 7;
/** How many rows are read and told at a time. Everyone is reached, however many share a day. */
const NOTICE_PAGE = 500;

type Notice = { title: string; body: string };

export function studentNotice(
  run: Pick<RunWithWorkLeft, "dueAt" | "extensionUsed" | "project">,
  when: "soon" | "tomorrow" | "past",
): Notice {
  const name = `“${run.project.product.title}”`;
  const day = formatIstDate(run.dueAt);
  const extension = run.extensionUsed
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
  body: `The student of “${owed.title}” is waiting for ${owed.what === "live defense" ? "the live defense" : `your ${owed.what}`}. It is due on ${formatIstDate(owed.dueAt)}. After that, their due date moves by the days they wait.`,
});

/** What the notice in the app is known by. The email about the same date names it too. */
export const studentNoticeKey = (run: Pick<RunWithWorkLeft, "id" | "dueAt">, when: "soon" | "tomorrow" | "past") =>
  noticeKey("project-due", run.id, run.dueAt, when);
export const mentorNoticeKey = (owed: Pick<OwedReview, "projectRunId" | "dueAt" | "what">) =>
  noticeKey("review-due", owed.projectRunId, owed.dueAt, owed.what.replace(" ", "-"));

/** The daily look at due dates: students and mentors are reminded. What is late is in the daily notice to staff (`src/lib/staff-work.ts`). */
export async function remindAboutDueDates(now = new Date(), pageSize = NOTICE_PAGE, until: Until = Infinity) {
  const today = istDay(now);
  const toStudent = (run: RunWithWorkLeft, when: "soon" | "tomorrow" | "past") => ({
    userId: run.user.id,
    kind: when === "past" ? ("project-change" as const) : ("due-soon" as const),
    category: "PROJECT" as const,
    actionUrl: `/learn/projects/${run.id}`,
    dedupeKey: studentNoticeKey(run, when),
    ...studentNotice(run, when),
  });
  const runsDue = (due: Prisma.DateTimeFilter) => (after?: DueCursor) =>
    loadRunsWithWorkLeft(now, { due, after }, pageSize);
  const ofRun = (run: RunWithWorkLeft) => ({ dueAt: run.dueAt, projectRunId: run.id });
  let dueDateNotices = 0;
  for await (const runs of pages(
    runsDue({ gte: istDayStart(today + 1), lt: istDayStart(today + FIRST_REMINDER_DAYS + 1) }),
    ofRun,
    pageSize,
    until,
  )) {
    dueDateNotices += await notifyOnce(
      runs.map((run) => toStudent(run, istDay(run.dueAt) === today + 1 ? "tomorrow" : "soon")),
    );
  }
  for await (const runs of pages(
    runsDue({ gte: istDayStart(today - OVERDUE_NOTICE_DAYS), lt: istDayStart(today) }),
    ofRun,
    pageSize,
    until,
  )) {
    dueDateNotices += await notifyOnce(runs.map((run) => toStudent(run, "past")));
  }
  for await (const reviews of pages(
    (after) => loadOwedReviews(now, { due: dayFromToday(now, 1), after }, pageSize),
    (owed) => owed,
    pageSize,
    until,
  )) {
    dueDateNotices += await notifyOnce(
      reviews.map((owed) => ({
        userId: owed.mentor.id,
        kind: "due-soon" as const,
        category: "MENTOR" as const,
        actionUrl: `/mentor/instances/${owed.projectRunId}`,
        dedupeKey: mentorNoticeKey(owed),
        ...mentorNotice(owed),
      })),
    );
  }

  return { dueDateNotices };
}

/** Reads a list to its end or until the time is up, page by page, from the last row of the page before. */
export async function* pages<T>(
  load: (after?: DueCursor) => Promise<T[]>,
  cursorOf: (row: T) => DueCursor,
  pageSize: number,
  until: Until = Infinity,
): AsyncGenerator<T[]> {
  let after: DueCursor | undefined;
  for (;;) {
    const rows = await load(after);
    if (rows.length > 0) yield rows;
    if (rows.length < pageSize || timeIsUp(until)) return;
    after = cursorOf(rows.at(-1)!);
  }
}

export const daysText = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;
