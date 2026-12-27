import "server-only";

import { env } from "@/env";
import type { OutboxEmail, Prisma } from "@/generated/prisma/client";
import { BRAND } from "@/lib/brand";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { summaryContent } from "@/lib/email/daily-summary";
import { firstOwnLink } from "@/lib/email/layout";
import { EmailRefusedError } from "@/lib/email/refused";
import { invitationStopLinks, withInvitationLinks } from "@/lib/enterprise/invitation-links";
import { interestStopLinks, withConfirmLink } from "@/lib/interests/links";
import { REACHABLE, whoGets } from "@/lib/notices/choices";
import { type EmailKind, isStoppableEmail, patienceOf } from "@/lib/notices/kinds";
import { localTime, type Person, waitsUntil } from "@/lib/notices/quiet-hours";
import { personFor } from "@/lib/notices/settings";
import { stopLinks } from "@/lib/notices/stop-links";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { keptSince } from "@/lib/retention";

/**
 * Email that waits for its time in `OutboxEmail` and is sent by the 15-minute sweep: reminders, and results and refunds,
 * which are queued with the event (`src/lib/event-emails.ts`). Sign-up, password and receipt mail does not pass through
 * here: it goes out at once with `sendEmail`.
 * How a message is sent once: docs/start-here/05-async-and-reliability.md, "Reminder email".
 */

/** What Resend's free plan sends in a UTC day. */
export const DAILY_EMAIL_LIMIT = 100;
/** The part of it that reminders leave for sign-up, password and receipt mail, and for results and refunds. */
export const DIRECT_MAIL_RESERVE = 40;
/**
 * Results and refunds, sent or refused. They take their share from the reserve, like a receipt, so no number of reminders holds them back.
 * Half of it stays for mail that goes out at once.
 */
export const EVENT_KINDS = ["final-marking", "appeal-decided", "refund-sent", "refund-refused"] as const;
export type EventEmailKind = (typeof EVENT_KINDS)[number];
export const EVENT_DAILY_LIMIT = DIRECT_MAIL_RESERVE / 2;

/**
 * A cohort was moved or cancelled. It goes to everybody in it at once, so it leaves places for the classes of the evening;
 * who finds none today gets it on one of the next days (`src/lib/learning/cohort-notices.ts`).
 */
const COHORT_KINDS = ["cohort-moved", "cohort-cancelled"];
export const COHORT_DAILY_LIMIT = 40;

/** Reminders of an invitation not accepted yet. One large roster must not use up the due dates' share. */
export const INVITATION_KINDS = ["invitation-waiting", "invitation-last-call"];
export const INVITATION_DAILY_LIMIT = 15;
/** Unread messages. The app shows them anyway, so a busy chat must not use up the due dates' share. */
const CHAT_KINDS = ["chat-unread"];
export const CHAT_DAILY_LIMIT = 15;
/** Asking for a review. A cohort that finishes on one day must not use up the due dates' share. */
const REVIEW_KINDS = ["review-request"];
export const REVIEW_DAILY_LIMIT = 10;
/**
 * "Notify me": the messages, and the questions to typed addresses, which any visitor can cause. Both come out of the share of
 * reminders and never out of the reserve. Something many people wait for opens to them over several days.
 */
const QUESTION_KINDS = ["notify-me-question"];
export const QUESTION_DAILY_LIMIT = 10;
const INTEREST_KINDS = ["notify-me", ...QUESTION_KINDS];
export const INTEREST_DAILY_LIMIT = 20;
/** What is new in a course, for teachers who asked for it. A platform with many courses must not use up the due dates' share. */
const COURSE_NEWS_KINDS = ["course-news"];
export const COURSE_NEWS_DAILY_LIMIT = 10;
/** One email a day with what waited (`startSummary`). It counts as one, and the emails in it count as none. */
export const SUMMARY_KIND = "daily-summary";
/**
 * Email that can wait for tomorrow's share, by its key in REMINDER_EMAILS. It gets a part of the outbox's share, so that a
 * busy day of due dates leaves room for a class in the evening.
 */
export const PATIENT_KINDS = [
  "project-due",
  "project-past-due",
  "review-due",
  ...INVITATION_KINDS,
  ...CHAT_KINDS,
  ...REVIEW_KINDS,
  ...INTEREST_KINDS,
  ...COURSE_NEWS_KINDS,
  "staff-waiting",
  SUMMARY_KIND,
];
export const PATIENT_DAILY_LIMIT = 30;

const MINUTE = 60_000;
/**
 * The wait after attempt N, at index N - 1. The first is longer than a function can live (5 minutes),
 * so a claim whose run died is never tried while that run might still be sending. After the last
 * wait the email has failed.
 */
export const RETRY_AFTER_MINUTES = [10, 30, 120, 360, 10] as const;
/** Somebody who has just asked for an email waits for it, but no longer than this. */
const JUST_ASKED_MS = 60 * MINUTE;
/** An email nobody should get now is asked about again, in case a moved class moves back. */
const RECHECK_MS = 10 * MINUTE;

const RUN_BUDGET_MS = 60_000;
const SEND_TIMEOUT_MS = 10_000;
/** So many failures in a row are the provider's, not one address's: the rest wait for the next run. */
const STOP_AFTER_FAILURES = 3;

/** Any constant: it only has to be the same for every claim. */
const CLAIM_LOCK = 26_001;

type Message = Pick<
  OutboxEmail,
  "kind" | "aboutId" | "aboutAt" | "subject" | "text" | "dueAt" | "usefulUntil"
> & {
  /** The key of the notice in the app about the same thing, if there is one. */
  noticeKey?: string;
};
/** An account, the address of an invitation, or somebody who waits for a course or project. The last two may have no account. */
type Recipient = { userId: string } | { invitationId: string } | { interestId: string };
export type NewReminder = Omit<Message, "kind"> & Recipient;

const reminder = (notice: EmailKind, reason: string, button: string, asked = false) => ({
  notice,
  why: `You got this email because ${reason}.`,
  button,
  /** Its reader has just asked for it. */
  asked,
});
const INVITED = reminder(
  "invitation-reminder",
  "this address has an invitation that nobody has answered",
  "Read the invitation",
);
const DUE = ["you have a project with a due date", "Open the project"] as const;
/**
 * Every email the outbox sends, by the kind stored with it: its kind of notice, which says whether it can be switched off,
 * and what the layout needs beyond the stored words.
 */
export const REMINDER_EMAILS = {
  "final-marking": reminder("result", "you handed in this project", "See the result"),
  "appeal-decided": reminder("result", "you appealed the final marking of this project", "See the decision"),
  "refund-sent": reminder("payment", "we refunded a payment of yours", "See your orders"),
  "refund-refused": reminder("payment", "you asked for a refund", "See your orders"),
  "organization-decided": reminder("application", "you are an owner of this organisation", "See where it stands"),
  "mentor-decided": reminder("application", "you applied to be a mentor", "See where it stands"),
  "class-change": reminder("class-change", "you take part in this class or call", "Open the page"),
  "cohort-moved": reminder("cohort-change", "you have a seat in this cohort", "Open your dashboard"),
  "cohort-cancelled": reminder("cohort-change", "you had a seat in this cohort", "Open your dashboard"),
  "live-class": reminder("class-reminder", "you are enrolled in this class", "Open your dashboard"),
  kickoff: reminder("class-reminder", "you are the student or the mentor of this project", "Open the project"),
  defense: reminder("class-reminder", "you are the student or the mentor of this project", "Open the project"),
  "project-due": reminder("due-soon", ...DUE),
  "project-past-due": reminder("project-change", ...DUE),
  "review-due": reminder("due-soon", "you are the mentor of this project", "Open the project"),
  "chat-unread": reminder("chat-message", `you use ${BRAND.name}`, "Open"),
  "review-request": reminder("review-request", "you finished this course or project", "Write a review"),
  "notify-me": reminder("notify-me", "you asked for this one message", "See the page"),
  "notify-me-question": reminder("notify-me", `this address was typed on ${BRAND.name}`, "Answer", true),
  "course-news": reminder("teaching", "you teach this course and asked for one email a day about it", "Open"),
  "staff-waiting": reminder("staff", `you are on the ${BRAND.name} staff`, "Open the dashboard"),
  "invitation-waiting": INVITED,
  "invitation-last-call": INVITED,
};
export type ReminderKind = keyof typeof REMINDER_EMAILS;

/** Each line of the summary has its own link, so it has no button. */
const SUMMARY_EMAIL = {
  notice: SUMMARY_KIND,
  why: "You got this email because you chose one email a day for everything that can wait.",
  button: null,
  asked: false,
} as const;
/** Undefined for a kind that a newer or older version of the site queued. */
const layoutOf = (kind: string) =>
  kind === SUMMARY_KIND
    ? SUMMARY_EMAIL
    : Object.hasOwn(REMINDER_EMAILS, kind)
      ? REMINDER_EMAILS[kind as ReminderKind]
      : undefined;

/** A kind may be in several shares; each must have room. Staff hear when one of the first two is used up. Every
 * kind is in exactly one of those two, so together they never take more than their sum. Exported for the test of that. */
export const SHARES: Array<{ kinds: readonly string[]; limit: number; tellStaff?: true }> = [
  { kinds: EVENT_KINDS, limit: EVENT_DAILY_LIMIT, tellStaff: true },
  {
    kinds: [...Object.keys(REMINDER_EMAILS), SUMMARY_KIND].filter(
      (kind) => !(EVENT_KINDS as readonly string[]).includes(kind),
    ),
    limit: DAILY_EMAIL_LIMIT - DIRECT_MAIL_RESERVE,
    tellStaff: true,
  },
  { kinds: PATIENT_KINDS, limit: PATIENT_DAILY_LIMIT },
  { kinds: COHORT_KINDS, limit: COHORT_DAILY_LIMIT },
  { kinds: INVITATION_KINDS, limit: INVITATION_DAILY_LIMIT },
  { kinds: CHAT_KINDS, limit: CHAT_DAILY_LIMIT },
  { kinds: REVIEW_KINDS, limit: REVIEW_DAILY_LIMIT },
  { kinds: INTEREST_KINDS, limit: INTEREST_DAILY_LIMIT },
  { kinds: QUESTION_KINDS, limit: QUESTION_DAILY_LIMIT },
  { kinds: COURSE_NEWS_KINDS, limit: COURSE_NEWS_DAILY_LIMIT },
];

/**
 * Stores each email once: one whose kind, subject matter, time and recipient are known is skipped, and so is one that its
 * person has switched off.
 */
export async function queueEmails(
  kind: ReminderKind,
  emails: NewReminder[],
  client: Prisma.TransactionClient = db,
): Promise<number> {
  const told = await whoGets(
    REMINDER_EMAILS[kind].notice,
    "EMAIL",
    emails.flatMap((email) => ("userId" in email ? email.userId : [])),
    client,
  );
  const wanted = emails.filter((email) => !("userId" in email) || told.has(email.userId));
  if (wanted.length === 0) return 0;
  const { count } = await client.outboxEmail.createMany({
    data: wanted.map((email) => ({ kind, ...email, nextAttemptAt: email.dueAt })),
    skipDuplicates: true,
  });
  return count;
}

const RECIPIENT = {
  user: { select: { id: true, email: true } },
  invitation: { select: { id: true, email: true, tokenHash: true } },
  interest: { select: { waiterKey: true, email: true, user: { select: { id: true, email: true } } } },
} satisfies Prisma.OutboxEmailInclude;
type Waiting = Prisma.OutboxEmailGetPayload<{ include: typeof RECIPIENT }>;

/** Exactly one recipient is there, and it has one address (SQL CHECKs). */
const addressOf = ({ user, invitation, interest }: Waiting): string =>
  (user ?? invitation ?? interest?.user ?? interest!).email!;

/** The account that reads it, or null. An address without an account may belong to one that has chosen. */
async function readerOf(email: Waiting): Promise<string | null> {
  const reader =
    email.user ??
    email.interest?.user ??
    (await db.user.findUnique({ where: { email: addressOf(email) }, select: { id: true } }));
  return reader?.id ?? null;
}

/** Whether its reader gets this kind by email. */
const readerWants = async (notice: EmailKind, reader: string | null): Promise<boolean> =>
  !reader || (await whoGets(notice, "EMAIL", [reader])).has(reader);

type StillWanted = (email: OutboxEmail, at: Date) => Promise<boolean>;

/**
 * Whether the email goes out at `at`, waits until the morning, or is a line of the summary that is due now. An email that was
 * tried keeps to itself: its reader may have it already.
 */
function timeFor(email: Waiting, person: Person, at: Date) {
  const { notice, asked } = layoutOf(email.kind)!;
  const untried = email.attempts === 0;
  if (untried && person.summary && email.summaryAt && email.summaryAt <= at) return "summary";
  return waitsUntil(
    {
      usefulUntil: email.usefulUntil,
      patience: patienceOf(notice, asked && at.getTime() - email.createdAt.getTime() < JUST_ASKED_MS),
      // A summary goes to an account. Reminders of an invitation carry links that are made when they are sent.
      forSummary: untried && email.kind !== SUMMARY_KIND && Boolean(email.user ?? email.interest?.user),
    },
    person,
    at,
  );
}

/**
 * Sends what is due, the most urgent first. Right before each one it asks `stillWanted`, and then what the person chose, so
 * switching a kind off also stops what already waits here. What can wait is put off until the reader's morning.
 */
export async function sendDueEmails(
  stillWanted: StillWanted,
  now = new Date(),
  /** Only about this, instead of with the next run. `asked`: somebody waits for it, so quiet hours don't count. */
  only?: { kind: ReminderKind; aboutId: string; asked?: true },
) {
  const startedAt = Date.now();
  const clock = () => new Date(now.getTime() + Date.now() - startedAt);
  const results = { sent: 0, held: 0, notSent: await closeOverdue(now), limitReached: false };

  let failuresInARow = 0;
  const usedUp = new Set<string>();
  while (Date.now() - startedAt < RUN_BUDGET_MS && failuresInARow < STOP_AFTER_FAILURES) {
    const at = clock();
    const next = (notNow: readonly string[]) =>
      db.outboxEmail.findFirst({
        where: {
          status: "PENDING",
          attempts: { lt: RETRY_AFTER_MINUTES.length },
          nextAttemptAt: { lte: at },
          usefulUntil: { gt: at },
          summaryId: null,
          kind: { equals: only?.kind, notIn: [...notNow] },
          aboutId: only?.aboutId,
        },
        orderBy: [{ usefulUntil: "asc" }, { id: "asc" }],
        include: RECIPIENT,
      });
    // Quiet hours end for many people at once. What piled up for them comes after a class that starts soon.
    let email = (await next([...usedUp, ...PATIENT_KINDS])) ?? (await next([...usedUp]));
    if (!email) break;
    const layout = layoutOf(email.kind);
    const reader = layout ? await readerOf(email) : null;
    const wanted =
      layout &&
      (email.kind === SUMMARY_KIND
        ? await summaryStands(email, reader!, at, stillWanted)
        : (await stillWanted(email, at)) && (await readerWants(layout.notice, reader)));
    if (wanted === "taken apart") continue;
    if (!wanted) {
      await db.outboxEmail.updateMany({
        where: unchanged(email),
        data: { nextAttemptAt: new Date(at.getTime() + RECHECK_MS) },
      });
      continue;
    }
    const time = only?.asked ? null : timeFor(email, await personFor(reader), at);
    if (time !== null && time !== "summary") {
      await db.outboxEmail.updateMany({
        where: unchanged(email),
        data: { nextAttemptAt: time.until, summaryAt: time.summary ? time.until : null },
      });
      continue;
    }
    let claim: Claim;
    let doubtBefore = email.inDoubt;
    if (time === "summary") {
      const started = await startSummary(reader!, email.summaryAt!, at, stillWanted);
      if (typeof started === "object" && "summary" in started) {
        email = started.summary;
        doubtBefore = false;
        claim = "claimed";
      } else claim = started;
    } else claim = await claimForSending(email, at);
    if (claim === "taken") continue;
    if (typeof claim === "object") {
      for (const kind of claim.usedUp) usedUp.add(kind);
      if (claim.tellStaff) {
        results.limitReached = true;
        await reportLimit(at);
      }
      continue;
    }

    const { invitation, interest } = email;
    const { notice, why, button } = layoutOf(email.kind)!;
    const to = addressOf(email);
    const text = invitation
      ? withInvitationLinks(email.text, invitation)
      : interest && email.kind === "notify-me-question"
        ? withConfirmLink(email.text, interest.waiterKey)
        : email.text;
    const url = button && firstOwnLink(text, env.NEXT_PUBLIC_APP_URL);
    let id: string;
    try {
      ({ id } = await sendEmail(
        {
          to,
          subject: email.subject,
          text,
          why,
          action: url ? { label: button, url } : undefined,
          ...(isStoppableEmail(notice)
            ? {
                kind: notice,
                stop: invitation
                  ? invitationStopLinks(invitation.id)
                  : interest
                    ? interestStopLinks(interest.waiterKey)
                    : stopLinks({ userId: email.user!.id, kind: notice }),
              }
            : { kind: notice }),
        },
        { key: `outbox/${email.id}`, timeoutMs: SEND_TIMEOUT_MS },
      ));
    } catch (err) {
      // `sendEmail` has reported the cause. The claim has already set the time of the next attempt.
      if (email.kind === SUMMARY_KIND) await noteFailure(email, doubtBefore || !(err instanceof EmailRefusedError));
      failuresInARow += 1;
      continue;
    }
    failuresInARow = 0;
    // What `sendEmail` answers when the delivery guard kept the message back.
    const held = id === "held" || id === "logged";
    const sentAt = clock();
    await db.$transaction([
      db.outboxEmail.updateMany({
        where: { id: email.id, status: "PENDING" },
        data: held ? { status: "HELD" } : { status: "SENT", sentAt, providerRef: id },
      }),
      // The lines of a summary went out with it.
      db.outboxEmail.updateMany({
        where: { summaryId: email.id, status: "PENDING" },
        data: { attempts: 1, lastAttemptAt: sentAt, ...(held ? { status: "HELD" } : { status: "SENT", sentAt }) },
      }),
    ]);
    results[held ? "held" : "sent"] += 1;
  }
  return results;
}

/** Deletes emails whose time has long passed. */
export async function purgeOutbox(now = new Date()): Promise<number> {
  const { count } = await db.outboxEmail.deleteMany({
    where: { usefulUntil: { lt: keptSince("outboxEmails", now) } },
  });
  return count;
}

/** The row as it was read: a run that got to it first has changed one of these. */
const unchanged = (email: OutboxEmail) =>
  ({
    id: email.id,
    status: "PENDING",
    attempts: email.attempts,
    nextAttemptAt: email.nextAttemptAt,
    summaryId: email.summaryId,
  }) satisfies Prisma.OutboxEmailWhereInput;

type Claim = "claimed" | "taken" | { usedUp: readonly string[]; tellStaff: boolean };

/** The first share of this kind that has no room left today. Lines of a summary count as none: the summary does. */
async function usedUpShare(tx: Prisma.TransactionClient, email: { id?: string; kind: string }, at: Date) {
  const today = {
    id: { not: email.id },
    status: { not: "HELD" },
    summaryId: null,
    lastAttemptAt: { gte: new Date(new Date(at).setUTCHours(0, 0, 0, 0)) },
  } satisfies Prisma.OutboxEmailWhereInput;
  for (const { kinds, limit, tellStaff } of SHARES) {
    if (!kinds.includes(email.kind)) continue;
    const used = await tx.outboxEmail.count({ where: { ...today, kind: { in: [...kinds] } } });
    if (used >= limit) return { usedUp: kinds, tellStaff: tellStaff ?? false };
  }
  return null;
}

/**
 * Whether a summary that was tried is tried again, with the same words and so the same key.
 *
 * When the provider refused it, it certainly did not arrive. Then any change since, such as a choice to stop, takes it apart, and
 * the lines that are still wanted go by themselves. When it may have arrived, they can't: they would come twice. Then a choice to
 * stop means that nothing more is sent, and otherwise it goes on as long as one line is of use. A ban is no choice, so a line that
 * reaches a banned person, a refund, still keeps it going.
 */
async function summaryStands(
  summary: OutboxEmail,
  userId: string,
  at: Date,
  stillWanted: StillWanted,
): Promise<boolean | "taken apart"> {
  const lines = await db.outboxEmail.findMany({ where: { summaryId: summary.id, status: "PENDING" } });
  const wanted: OutboxEmail[] = [];
  for (const line of lines) {
    if (await readerWants(layoutOf(line.kind)!.notice, userId)) wanted.push(line);
  }
  const wantsAll = wanted.length === lines.length && (await readerWants(SUMMARY_KIND, userId));
  if (summary.inDoubt) {
    const isBanned = (await db.user.count({ where: { id: userId, ...REACHABLE } })) === 0;
    return (wantsAll || isBanned) && wanted.some((line) => line.usefulUntil > at);
  }
  if (wantsAll && (await Promise.all(lines.map((line) => stillWanted(line, at)))).every(Boolean)) return true;
  await db.$transaction(async (tx) => {
    const { count } = await tx.outboxEmail.updateMany({ where: unchanged(summary), data: { status: "EXPIRED" } });
    if (count === 1) await freeLines(tx, { id: summary.id }, at);
  });
  return "taken apart";
}

/** The lines of these summaries go by themselves from now on. */
const freeLines = (client: Prisma.TransactionClient, summary: Prisma.OutboxEmailWhereInput, nextAttemptAt: Date) =>
  client.outboxEmail.updateMany({
    where: { status: "PENDING", summary: { is: summary } },
    data: { summaryId: null, summaryAt: null, nextAttemptAt },
  });

/**
 * After a failed try. In doubt, a summary is tried for as long as any line is of use, because nothing can take its place. A
 * refused one ends with its first line, and the others then go by themselves.
 */
async function noteFailure(summary: OutboxEmail, inDoubt: boolean) {
  const lines = await db.outboxEmail.findMany({ where: { summaryId: summary.id }, select: { usefulUntil: true } });
  if (lines.length === 0) return;
  const ends = lines.map((line) => line.usefulUntil.getTime());
  await db.outboxEmail.updateMany({
    where: { id: summary.id, status: "PENDING" },
    data: { inDoubt, usefulUntil: new Date(inDoubt ? Math.max(...ends) : Math.min(...ends)) },
  });
}

/** Takes emails out of a summary, so that each is looked at by itself again. */
const letGo = (lines: OutboxEmail[], nextAttemptAt: Date) =>
  db.outboxEmail.updateMany({
    where: { OR: lines.map(unchanged) },
    data: { summaryAt: null, nextAttemptAt },
  });

/**
 * Makes the summary of what waited for it, and claims it for this run. Each line is asked about once more: one that nobody
 * wants now goes back to waiting, one that was read in the app is done. Without lines there is no summary. When the day has
 * no place left for it, its lines go by themselves, so that a result still finds a place in its own share.
 *
 * The words are stored with the first attempt and never change, so that a retry is recognised by the email provider. The day
 * is part of the key, so two runs at once make one.
 */
async function startSummary(
  userId: string,
  summaryAt: Date,
  at: Date,
  stillWanted: StillWanted,
): Promise<{ summary: Waiting } | Exclude<Claim, "claimed">> {
  const waiting = await db.outboxEmail.findMany({
    where: {
      OR: [{ userId }, { interest: { is: { userId } } }],
      status: "PENDING",
      attempts: 0,
      summaryId: null,
      summaryAt: { lte: at },
      usefulUntil: { gt: at },
    },
    orderBy: [{ usefulUntil: "asc" }, { id: "asc" }],
    include: RECIPIENT,
  });
  const wanted: Waiting[] = [];
  const unwanted: Waiting[] = [];
  for (const email of waiting) {
    const layout = layoutOf(email.kind);
    const wants = layout && (await stillWanted(email, at)) && (await readerWants(layout.notice, userId));
    (wants ? wanted : unwanted).push(email);
  }
  const seen = await db.notification.findMany({
    where: { userId, readAt: { not: null }, dedupeKey: { in: wanted.flatMap((email) => email.noticeKey ?? []) } },
    select: { dedupeKey: true, readAt: true },
  });
  // Messages of one hour share a notice, which may have been read before this one came. A date ahead has one notice only.
  const wasRead = ({ noticeKey, aboutAt }: Waiting) =>
    seen.some((n) => n.dedupeKey === noticeKey && (n.readAt! >= aboutAt || aboutAt > at));
  const [read, lines] = partition(wanted, wasRead);
  if (unwanted.length > 0) await letGo(unwanted, new Date(at.getTime() + RECHECK_MS));
  if (read.length > 0) {
    await db.outboxEmail.updateMany({
      where: { OR: read.map(unchanged) },
      data: { status: "EXPIRED" },
    });
  }
  if (lines.length === 0) return "taken";

  const { zone } = await personFor(userId);
  const day = new Date(localTime(summaryAt, zone).day * 1_440 * MINUTE);
  const outcome = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK}::bigint)`;
    if (await tx.outboxEmail.count({ where: { kind: SUMMARY_KIND, userId, aboutAt: day } })) return "made";
    const full = await usedUpShare(tx, { kind: SUMMARY_KIND }, at);
    if (full) return full;
    const summary = await tx.outboxEmail.create({
      data: {
        kind: SUMMARY_KIND,
        aboutId: userId,
        aboutAt: day,
        userId,
        ...summaryContent(lines, env.NEXT_PUBLIC_APP_URL),
        dueAt: summaryAt,
        // Until its last line is of no use. `noteFailure` shortens it when it was refused.
        usefulUntil: new Date(
          Math.min(summaryAt.getTime() + 1_440 * MINUTE, Math.max(...lines.map((l) => l.usefulUntil.getTime()))),
        ),
        ...firstAttempt(at),
      },
      include: RECIPIENT,
    });
    const attached = await tx.outboxEmail.updateMany({
      where: { OR: lines.map(unchanged) },
      data: { summaryId: summary.id },
    });
    // Somebody changed a choice, or another run has one of them: no summary, and the next look starts from what is true then.
    if (attached.count !== lines.length) throw new LinesChanged();
    return { summary };
  }).catch((err: unknown) => {
    if (err instanceof LinesChanged) return "taken" as const;
    throw err;
  });
  if (outcome === "made" || (typeof outcome === "object" && "usedUp" in outcome)) await letGo(lines, at);
  return outcome === "made" ? "taken" : outcome;
}

class LinesChanged extends Error {}

function partition<T>(all: T[], test: (item: T) => boolean): [T[], T[]] {
  return [all.filter(test), all.filter((item) => !test(item))];
}

/** The attempt counts, and the time of the next one is set, before anything is sent. */
const firstAttempt = (at: Date) => ({
  attempts: 1,
  inDoubt: true,
  lastAttemptAt: at,
  nextAttemptAt: new Date(at.getTime() + RETRY_AFTER_MINUTES[0] * MINUTE),
});

/**
 * Takes the email for this run, unless another run has it or the day's allowance is used up. Claims
 * happen one at a time, so two runs cannot both take the last place.
 */
async function claimForSending(
  email: OutboxEmail,
  at: Date,
): Promise<Claim> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK}::bigint)`;
    const full = await usedUpShare(tx, email, at);
    if (full) return full;
    const { count } = await tx.outboxEmail.updateMany({
      where: unchanged(email),
      data: {
        attempts: { increment: 1 },
        inDoubt: true,
        lastAttemptAt: at,
        nextAttemptAt: new Date(at.getTime() + RETRY_AFTER_MINUTES[email.attempts]! * MINUTE),
      },
    });
    return count === 1 ? "claimed" : "taken";
  });
}

/** Closes what can no longer be sent. What was tried in vain is a failure, and is reported. */
async function closeOverdue(now: Date): Promise<number> {
  const failed = await db.outboxEmail.updateManyAndReturn({
    where: {
      status: "PENDING",
      attempts: { gt: 0 },
      // The last attempt is over.
      nextAttemptAt: { lte: now },
      OR: [{ usefulUntil: { lte: now } }, { attempts: { gte: RETRY_AFTER_MINUTES.length } }],
    },
    data: { status: "FAILED" },
    select: { id: true, kind: true, attempts: true },
  });
  // A summary that certainly never went out gives back its lines, so a result in it still has the rest of its own time. One that
  // may have arrived takes them along.
  await freeLines(db, { status: "FAILED", inDoubt: false }, now);
  await db.outboxEmail.updateMany({
    where: { status: "PENDING", summary: { is: { status: "FAILED" } } },
    data: { status: "FAILED", attempts: 1, lastAttemptAt: now },
  });
  await db.outboxEmail.updateMany({
    where: { status: "PENDING", attempts: 0, summaryId: null, usefulUntil: { lte: now } },
    data: { status: "EXPIRED" },
  });
  const report = createRunReporter("email");
  for (const email of failed) report.add("outbox-email-failed", new Error("email not sent"), email);
  report.flush();
  return failed.length;
}

async function reportLimit(at: Date) {
  const waiting = await db.outboxEmail.count({
    where: { status: "PENDING", summaryId: null, nextAttemptAt: { lte: at }, usefulUntil: { gt: at } },
  });
  await notifyStaffDaily(
    "email-limit",
    {
      category: "LIVE",
      title: "Daily email limit reached",
      body: `Emails waiting: ${waiting}. Sending goes on after 5:30 am IST; a reminder whose class or kickoff has started by then is not sent. Sign-up and password mail still goes out.`,
      actionUrl: "/admin",
    },
    at,
  );
}
