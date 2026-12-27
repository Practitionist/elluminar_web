import "server-only";

import { after as afterResponse } from "next/server";

import { env } from "@/env";
import { BRAND } from "@/lib/brand";
import type { Prisma } from "@/generated/prisma/client";
import { type AskedReminder, queueReminderMessages, sendBrowserMessages } from "@/lib/browser-messages/outbox";
import { classChangeEmails, type NearChange } from "@/lib/class-changes";
import { unreadChatEmails } from "@/lib/chat/notices";
import { db } from "@/lib/db";
import { queueEmails, REMINDER_EMAILS, type ReminderKind, sendDueEmails, type NewReminder } from "@/lib/email/outbox";
import { EVENT_EMAILS } from "@/lib/event-emails";
import { formatIstDate, formatIstDateTime, istDay, istDayStart } from "@/lib/ist";
import { mentorNotice, mentorNoticeKey, studentNotice, studentNoticeKey } from "@/lib/learning/due-date-reminders";
import { dayFromToday, loadOwedReviews, loadRunsWithWorkLeft } from "@/lib/learning/due-dates";
import { cohortCancelledEmails, cohortMovedEmails } from "@/lib/learning/cohort-notices";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { STARTED_RUN_STATUSES, WORKING_MENTOR_STATUSES } from "@/lib/learning/project-runs";
import { findWaitingInvitations } from "@/lib/enterprise/waiting-invitations";
import { interestEmails, interestQuestions, questionsToAsk } from "@/lib/interests/mail";
import { mentorDecidedEmails, organizationDecidedEmails } from "@/lib/application-answers";
import { courseNews } from "@/lib/learning/course-news";
import { titleForEmail } from "@/lib/names";
import { captureExceptionThrottled, createRunReporter } from "@/lib/observability/throttled-capture";
import { reviewRequests } from "@/lib/reviews/daily";
import { staffWaitingEmails } from "@/lib/staff-work";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * Reminder emails. To add one, write a function like the ones below, list it in `REMINDERS`, and give it its kind of
 * notice and its button in `REMINDER_EMAILS` (`src/lib/email/outbox.ts`). It
 * returns every reminder that should be out at `now`, each with:
 *  - its key: `aboutId` (what it is about), `aboutAt` (the time it announces) and the recipient: a
 *    `userId`, or an `invitationId` or `interestId` for someone who may have no account. The same key is sent once; a
 *    new time is a new key;
 *  - `dueAt` and `usefulUntil`, at most 24 hours apart, with `dueAt <= now < usefulUntil`. Say truly until when it is of use:
 *    quiet hours and the daily summary put it off, but never so far that it comes too late;
 *  - `noticeKey`, when the app has a notice about the same thing: once that is read, the daily summary leaves it out.
 *
 * The same function answers "still wanted?": right before sending it is asked again with `only`, and
 * a reminder it no longer returns is not sent. So everything that must be true of the recipient
 * (access, an assignment) and of the event (not cancelled) belongs in its query.
 *
 * Reminders are service messages: no promotion. Link to a page of ours that checks access, never to
 * the meeting itself.
 */
/** `only.userId` is missing for a reminder that goes to an invitation or to somebody who waits. */
type FindReminders = (now: Date, only?: { aboutId: string; userId?: string }) => Promise<NewReminder[]>;

const MINUTE = 60_000;
/** The sweep comes 15 to 30 minutes apart, so this arrives 45 to 75 minutes before the class. */
const CLASS_LEAD_MS = 75 * MINUTE;
const KICKOFF_LEAD_MS = 24 * 60 * MINUTE;

const reachable = { erasedAt: null, banned: false };
const before = (at: Date, ms: number) => new Date(at.getTime() - ms);
const after = (at: Date, ms: number) => new Date(at.getTime() + ms);

/** A live class, to every learner whose access to the cohort is live. */
const liveClass: FindReminders = async (now, only) => {
  const classes = await db.liveSession.findMany({
    where: {
      id: only?.aboutId,
      purpose: "COHORT_CLASS",
      status: "SCHEDULED",
      scheduledStartAt: { gt: now, lte: after(now, CLASS_LEAD_MS) },
      cohort: { status: { not: "CANCELLED" } },
    },
    select: {
      id: true,
      title: true,
      scheduledStartAt: true,
      course: { select: { product: { select: { title: true } } } },
      cohort: {
        select: {
          enrollments: {
            where: { userId: only?.userId, user: reachable, ...accessGrantingEnrollmentWhere(now) },
            select: { userId: true },
          },
        },
      },
    },
  });
  return classes.flatMap(({ id, title, scheduledStartAt, course, cohort }) => {
    const starts = formatIstDateTime(scheduledStartAt);
    return (cohort?.enrollments ?? []).map(({ userId }) => ({
      aboutId: id,
      aboutAt: scheduledStartAt,
      userId,
      dueAt: before(scheduledStartAt, CLASS_LEAD_MS),
      usefulUntil: scheduledStartAt,
      subject: `Live class at ${starts}: ${titleForEmail(title)}`,
      text: [
        `Your live class “${titleForEmail(title)}”${course ? ` (${titleForEmail(course.product.title)})` : ""} starts at ${starts}.`,
        "",
        `Join from your dashboard: ${env.NEXT_PUBLIC_APP_URL}/learn`,
      ].join("\n"),
    }));
  });
};

/**
 * A project's kickoff, to its learner and its mentor, who is also told when it has no meeting link.
 * Without a mentor there is no kickoff to hold.
 */
const kickoff: FindReminders = async (now, only) => {
  const mentorOnDuty = {
    role: "PRIMARY",
    unassignedAt: null,
    mentorProfile: { status: { in: WORKING_MENTOR_STATUSES } },
  } satisfies Prisma.MentorAssignmentWhereInput;
  const runs = await db.projectRun.findMany({
    where: {
      id: only?.aboutId,
      status: { in: STARTED_RUN_STATUSES },
      mentorKickoffAt: { gt: now, lte: after(now, KICKOFF_LEAD_MS) },
      mentorAssignments: { some: mentorOnDuty },
    },
    select: {
      id: true,
      mentorKickoffAt: true,
      project: { select: { product: { select: { title: true } } } },
      user: { select: { id: true, erasedAt: true, banned: true } },
      mentorAssignments: {
        where: mentorOnDuty,
        select: {
          kickoffUrl: true,
          mentorProfile: {
            select: { user: { select: { id: true, erasedAt: true, banned: true } } },
          },
        },
      },
    },
  });
  return runs.flatMap((run) => {
    const kickoffAt = run.mentorKickoffAt!;
    const starts = formatIstDateTime(kickoffAt);
    const people = [
      { user: run.user, page: `/learn/projects/${run.id}`, todo: [] },
      ...run.mentorAssignments.map((a) => ({
        user: a.mentorProfile.user,
        page: `/mentor/instances/${run.id}`,
        todo: a.kickoffUrl ? [] : ["It has no meeting link yet, so nobody can join. Please add one.", ""],
      })),
    ];
    return people
      .filter(({ user }) => !user.erasedAt && !user.banned && (!only || user.id === only.userId))
      .map(({ user, page, todo }) => ({
        aboutId: run.id,
        aboutAt: kickoffAt,
        userId: user.id,
        dueAt: before(kickoffAt, KICKOFF_LEAD_MS),
        usefulUntil: kickoffAt,
        subject: `Project kickoff at ${starts}: ${titleForEmail(run.project.product.title)}`,
        text: [
          `The kickoff for “${titleForEmail(run.project.product.title)}” is at ${starts}.`,
          "",
          ...todo,
          `Open the project and join from there: ${env.NEXT_PUBLIC_APP_URL}${page}`,
        ].join("\n"),
      }));
  });
};

/** A live defense, to its student and its mentor. It always has a meeting link. */
const defense: FindReminders = async (now, only) => {
  const calls = await db.liveSession.findMany({
    where: {
      id: only?.aboutId,
      purpose: "DEFENSE",
      outcome: null,
      scheduledStartAt: { gt: now, lte: after(now, KICKOFF_LEAD_MS) },
      projectRun: { status: { in: STARTED_RUN_STATUSES } },
      mentorAssignment: { unassignedAt: null, mentorProfile: { status: { in: WORKING_MENTOR_STATUSES } } },
    },
    select: {
      id: true,
      scheduledStartAt: true,
      host: { select: { id: true, erasedAt: true, banned: true } },
      projectRun: {
        select: {
          id: true,
          project: { select: { product: { select: { title: true } } } },
          user: { select: { id: true, erasedAt: true, banned: true } },
        },
      },
    },
  });
  return calls.flatMap(({ id, scheduledStartAt, host, projectRun }) => {
    if (!projectRun) return [];
    const starts = formatIstDateTime(scheduledStartAt);
    const title = titleForEmail(projectRun.project.product.title);
    return [
      { user: projectRun.user, page: `/learn/projects/${projectRun.id}` },
      { user: host, page: `/mentor/instances/${projectRun.id}` },
    ]
      .filter(({ user }) => !user.erasedAt && !user.banned && (!only || user.id === only.userId))
      .map(({ user, page }) => ({
        aboutId: id,
        aboutAt: scheduledStartAt,
        userId: user.id,
        dueAt: before(scheduledStartAt, KICKOFF_LEAD_MS),
        usefulUntil: scheduledStartAt,
        subject: `Live defense at ${starts}: ${title}`,
        text: [
          `The live defense of “${title}” is at ${starts}.`,
          "",
          `Open the project and join from there: ${env.NEXT_PUBLIC_APP_URL}${page}`,
        ].join("\n"),
      }));
  });
};

/**
 * Email about a due date belongs to a day in India that begins at 9 in the morning, and can be sent until 9 the next
 * day. So what the day's share of email left over goes out after the share is renewed, at 5:30.
 */
const MORNING = 9;

/** The day `now` belongs to, and when its email can be sent. */
function mailDay(now: Date) {
  const at = before(now, MORNING * 60 * MINUTE);
  return {
    at,
    window: {
      dueAt: istDayStart(istDay(at), MORNING),
      usefulUntil: istDayStart(istDay(at) + 1, MORNING),
    },
  };
}

/** A project's due date, to its student: the day before it, or the day after when work is still missing. */
const projectDue =
  (when: "tomorrow" | "past"): FindReminders =>
  async (now, only) => {
    const { at, window } = mailDay(now);
    const runs = await loadRunsWithWorkLeft(now, {
      due: dayFromToday(at, when === "tomorrow" ? 1 : -1),
      projectRunId: only?.aboutId,
    });
    return runs
      .filter(({ user }) => !user.erasedAt && !user.banned && (!only || user.id === only.userId))
      .map((run) => {
        const title = titleForEmail(run.project.product.title);
        const { body } = studentNotice({ ...run, project: { product: { title } } }, when);
        const day = formatIstDate(run.dueAt);
        return {
          aboutId: run.id,
          aboutAt: run.dueAt,
          userId: run.user.id,
          noticeKey: studentNoticeKey(run, when),
          ...window,
          subject: `${when === "past" ? "Was due on" : "Due on"} ${day}: ${title}`,
          text: `${body}\n\nOpen the project: ${env.NEXT_PUBLIC_APP_URL}/learn/projects/${run.id}`,
        };
      });
  };

/** A review or a final marking due tomorrow, to the mentor who owes it. */
const reviewDue: FindReminders = async (now, only) => {
  const { at, window } = mailDay(now);
  const owed = await loadOwedReviews(now, {
    due: dayFromToday(at, 1),
    mentorUserId: only?.userId,
    projectRunId: only?.aboutId,
  });
  return owed
    .filter(({ mentor }) => !mentor.erasedAt && !mentor.banned)
    .map((review) => {
      const title = titleForEmail(review.title);
      const { body } = mentorNotice({ ...review, title });
      return {
        aboutId: review.projectRunId,
        aboutAt: review.dueAt,
        userId: review.mentor.id,
        noticeKey: mentorNoticeKey(review),
        ...window,
        subject: `Review due on ${formatIstDate(review.dueAt)}: ${title}`,
        text: `${body}\n\nOpen the project: ${env.NEXT_PUBLIC_APP_URL}/mentor/instances/${review.projectRunId}`,
      };
    });
};

/**
 * An invitation from a college or company that nobody has answered, to the address it was typed
 * for. Two in all: from day 3, and from day 10 after it was sent. One that finds no room in the
 * day's share is tried the next day until its days are over. The links are added when it is sent.
 */
const invitationWaiting =
  (kind: string, days: { from: number; to: number }): FindReminders =>
  async (now, only) => {
    const { at, window } = mailDay(now);
    const waiting = await findWaitingInvitations({ kind, days, day: istDay(at), window, now, only });
    return waiting.map(({ id, expiresAt, organizationName }) => ({
      aboutId: id,
      aboutAt: window.dueAt,
      invitationId: id,
      ...window,
      subject: `Reminder: ${organizationName} invited you to learn on ${BRAND.name}`,
      text: [
        `${organizationName} has invited this address to courses and projects it pays for on ${BRAND.name}. The invitation has not been answered yet and is open until ${formatIstDate(expiresAt)}.`,
        `Before you accept, you can read what ${organizationName} would be able to see. If you do nothing, you don't get what it pays for, and nothing else changes.`,
      ].join("\n\n"),
    }));
  };

/** One question a week after somebody finished a course or project: would they review it? */
const reviewRequest: FindReminders = (now, only) => {
  const { at, window } = mailDay(now);
  return reviewRequests(istDay(at), window, only);
};

/** A typed address is asked whether it wants the message below. */
const notifyMeQuestion: FindReminders = (now, only) => interestQuestions(now, mailDay(now).window, only);

/** Something people wait for can be had now: once to each, the first ten a day for one free seat. */
const notifyMe: FindReminders = (now, only) => interestEmails(now, mailDay(now).window, only);

/** What is new in a course, once a day, to its teachers who asked for that. */
const courseNewsDaily: FindReminders = (now, only) => courseNews(mailDay(now).window, only);

/** What waits for a person, to staff who have not read the day's notice about it. */
const staffWaiting: FindReminders = (now, only) => {
  const { at, window } = mailDay(now);
  return staffWaitingEmails(istDay(at), window, only);
};

const REMINDERS: Record<ReminderKind, FindReminders> = {
  // What is near comes first, for a run whose time is short.
  "live-class": liveClass,
  kickoff,
  defense,
  "class-change": classChangeEmails,
  ...EVENT_EMAILS,
  "organization-decided": organizationDecidedEmails,
  "mentor-decided": mentorDecidedEmails,
  "cohort-moved": cohortMovedEmails,
  "cohort-cancelled": cohortCancelledEmails,
  "project-due": projectDue("tomorrow"),
  "project-past-due": projectDue("past"),
  "review-due": reviewDue,
  "chat-unread": unreadChatEmails,
  "review-request": reviewRequest,
  "notify-me-question": notifyMeQuestion,
  "notify-me": notifyMe,
  "course-news": courseNewsDaily,
  "staff-waiting": staffWaiting,
  "invitation-waiting": invitationWaiting("invitation-waiting", { from: 3, to: 9 }),
  "invitation-last-call": invitationWaiting("invitation-last-call", { from: 10, to: 13 }),
};

/** Puts the reminders that are due in the outbox, then sends what waits there. */
export async function sweepReminders(now = new Date(), until?: Until) {
  const failures = createRunReporter("reminders");
  let queued = 0;
  // Half of the time is kept for sending what waits already.
  const queueUntil = until === undefined ? Infinity : (Date.now() + until) / 2;
  for (const kind of Object.keys(REMINDERS) as ReminderKind[]) {
    if (timeIsUp(queueUntil)) break;
    try {
      const reminders = await REMINDERS[kind](now);
      queued += await queueEmails(kind, reminders);
      await queueReminderMessages(kind, REMINDER_EMAILS[kind].notice, reminders);
    } catch (err) {
      failures.add(`${kind}-not-queued`, err);
    }
  }
  failures.flush();
  return { queued, ...(await sendDueEmails(stillWanted, now, undefined, until)) };
}

/** Asks a typed address at once instead of with the next sweep, which takes over whatever does not work here. */
export async function askNow(waiterKey: string, now = new Date()): Promise<void> {
  const kind = "notify-me-question";
  await queueEmails(kind, await questionsToAsk(now, mailDay(now).window, waiterKey));
  await sendDueEmails(stillWanted, now, { kind, aboutId: waiterKey, asked: true });
}

/** Sends the messages that wait for a browser, after asking about each reminder among them once more. */
export const sweepBrowserMessages = (now = new Date(), only?: string, until?: Until) =>
  sendBrowserMessages(
    async (reminder, at) => Object.hasOwn(REMINDERS, reminder.kind) && stillWanted(reminder, at),
    now,
    only,
    until,
  );

/**
 * Sends what was queued about a class or call that is near, right after the answer to whoever changed it. Quiet hours, choices
 * and shares count as always. It takes the rows that the sweep would take, so each goes out once, and what does not work here
 * goes out with the sweep. Call it after the commit.
 */
export function sendChangeNow(change: NearChange | null): void {
  if (!change) return;
  afterResponse(async () => {
    try {
      await sweepBrowserMessages(new Date(), change.key);
      await sendDueEmails(stillWanted, new Date(), { kind: "class-change", aboutId: change.aboutId });
    } catch (err) {
      captureExceptionThrottled("class-change-not-sent", err, { tags: { area: "reminders" } });
    }
  });
}

async function stillWanted(
  { kind, aboutId, aboutAt, userId }: Omit<AskedReminder, "userId"> & { userId: string | null },
  at: Date,
): Promise<boolean> {
  // `sendDueEmails` asks only about kinds it knows.
  const wanted = await REMINDERS[kind as ReminderKind](at, { aboutId, userId: userId ?? undefined });
  return wanted.some((reminder) => reminder.aboutAt.getTime() === aboutAt.getTime());
}
