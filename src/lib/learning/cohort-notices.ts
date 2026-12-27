import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { finishedInWords, MOVE_NOTICE_MS, movedSeatInWords, type SeatRefund, seatRefunds } from "@/lib/commerce/course-refund";
import { db } from "@/lib/db";
import type { NewReminder } from "@/lib/email/outbox";
import { formatIstDate } from "@/lib/ist";
import { sanitizeName, titleForEmail } from "@/lib/names";

/**
 * What the people in a cohort hear when it is moved or cancelled (`./cohort-changes.ts`): a notice in the app with the
 * change itself, and one email each. The emails come from here every 15 minutes until everybody was written to, because a
 * large cohort does not fit in one day's share of email.
 */

const DAY = 86_400_000;
/** How long an email about a change is still tried. The notice in the app is there at once. */
const TRIED_FOR_DAYS = 14;

/** Access that was live at that moment, also when it has ended since: a refund can be quicker than the email. */
const liveAt = (at: Date) =>
  ({
    startsAt: { lte: at },
    AND: [
      { OR: [{ revokedAt: null }, { revokedAt: { gt: at } }] },
      { OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] },
    ],
  }) satisfies Prisma.EnrollmentGrantWhereInput;

type InCohort = {
  userId: string;
  /** The order line of a seat they paid for themselves, or null. */
  seatId: string | null;
};

/** Everybody who was in the cohort at that moment. */
export async function peopleInCohort(
  client: Pick<Prisma.TransactionClient, "enrollment">,
  cohortId: string,
  at: Date,
  only?: { userId?: string },
): Promise<InCohort[]> {
  const rows = await client.enrollment.findMany({
    where: { cohortId, userId: only?.userId, grants: { some: liveAt(at) } },
    orderBy: { id: "asc" },
    select: {
      userId: true,
      grants: {
        where: { ...liveAt(at), source: "PURCHASE", orderItem: { totalMinor: { gt: 0n } } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { orderItemId: true },
      },
    },
  });
  return rows.map(({ userId, grants }) => ({ userId, seatId: grants[0]?.orderItemId ?? null }));
}

/** The same people, each with what a refund of their seat stands on at `now`. Null for who paid nothing. */
export async function withRefunds(
  client: Pick<Prisma.TransactionClient, "orderItem">,
  people: InCohort[],
  now: Date,
): Promise<Array<{ userId: string; refund: SeatRefund | null }>> {
  const refunds = await seatRefunds(client, people.flatMap((p) => p.seatId ?? []), now);
  return people.map(({ userId, seatId }) => ({ userId, refund: seatId ? refunds.get(seatId)! : null }));
}

export const movedWords = (move: { fromStartsAt: Date; toStartsAt: Date }, refund: SeatRefund | null) => [
  `The start is now ${formatIstDate(move.toStartsAt)}, not ${formatIstDate(move.fromStartsAt)}. The times of the classes are under Live classes; you are told when one of them changes.`,
  refund ? movedSeatInWords(refund) : "You keep your seat and don't have to do anything.",
];

/** Whether the refund of a cancelled cohort's seat is left to its buyer, who has completed the course. */
export const isLeftToBuyer = (refund: SeatRefund | null) => Boolean(refund?.terms.finished && !refund.asked);

export const cancelledWords = (reason: string, refund: SeatRefund | null) => [
  "This cohort won't take place, and its planned classes are called off.",
  `The reason: ${reason}`,
  !refund
    ? "You paid nothing for your seat, so there is nothing to refund. You keep the lessons of the course."
    : isLeftToBuyer(refund)
      ? finishedInWords(refund.terms.finished!)
      : `You get back everything you paid for your seat. You don't have to ask: the refund is prepared, and a person on our team confirms it. Your access to the lessons ends when the refund is sent.${
          refund.asked
            ? ""
            : " If you finish the course before that, we send nothing by itself, because a refund also ends your certificate. You can then choose."
        }`,
];

const firstAfter = (at: Date, dates: Date[]) =>
  dates.filter((d) => d > at).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

/** The next moment somebody would have come for when a cohort was moved: its old start or its new one. */
export const nextMomentMoved = (move: { fromStartsAt: Date; toStartsAt: Date }, at: Date) =>
  firstAfter(at, [move.fromStartsAt, move.toStartsAt]);

/** The same for a cancelled one: its start, or the first class that the cancelling called off. */
export async function nextMomentCancelled(
  client: Pick<Prisma.TransactionClient, "liveSession">,
  cohort: { id: string; startsAt: Date },
  at: Date,
): Promise<Date | null> {
  const next = await client.liveSession.findFirst({
    where: {
      cohortId: cohort.id,
      purpose: "COHORT_CLASS",
      status: "CANCELLED",
      scheduledStartAt: { gt: at },
      // Not one that was cancelled alone before, which has its own notice.
      updatedAt: { gte: at },
    },
    orderBy: { scheduledStartAt: "asc" },
    select: { scheduledStartAt: true },
  });
  return firstAfter(at, [cohort.startsAt, ...(next ? [next.scheduledStartAt] : [])]);
}

/**
 * The day after the change that `now` is in. Each person's email has one row a day, until one of them was tried. The first
 * day's is of use until the next moment somebody would come for, so that a near one does not wait for the morning. Once that
 * has passed, the email still says what holds, so it has the whole day.
 */
function mailWindow(changedAt: Date, now: Date, nextMoment: Date | null) {
  const day = Math.floor((now.getTime() - changedAt.getTime()) / DAY);
  if (day < 0 || day >= TRIED_FOR_DAYS) return null;
  const dueAt = new Date(changedAt.getTime() + day * DAY);
  const dayEnds = new Date(dueAt.getTime() + DAY);
  const isNear = day === 0 && nextMoment !== null && nextMoment > now && nextMoment < dayEnds;
  return { dueAt, usefulUntil: isNear ? nextMoment : dayEnds };
}

type Only = { aboutId: string; userId?: string };
const since = (now: Date) => ({ gt: new Date(now.getTime() - TRIED_FOR_DAYS * DAY), lte: now });

/** One email to each of these people whose email about this change was not tried on an earlier day. */
async function emailsAbout(
  kind: "cohort-moved" | "cohort-cancelled",
  aboutId: string,
  window: { dueAt: Date; usefulUntil: Date },
  people: InCohort[],
  now: Date,
  /** Null: nothing to say to them any more. */
  words: (refund: SeatRefund | null) => { subject: string; paragraphs: string[] } | null,
): Promise<NewReminder[]> {
  const tried = await db.outboxEmail.findMany({
    where: { kind, aboutId, attempts: { gt: 0 }, aboutAt: { lt: window.dueAt } },
    select: { userId: true },
  });
  const done = new Set(tried.map((t) => t.userId));
  const waiting = await withRefunds(db, people.filter(({ userId }) => !done.has(userId)), now);
  return waiting.flatMap(({ userId, refund }) => {
    const said = words(refund);
    if (!said) return [];
    const { subject, paragraphs } = said;
    const page = `${env.NEXT_PUBLIC_APP_URL}${refund ? "/learn/orders" : "/learn"}`;
    return {
      aboutId,
      aboutAt: window.dueAt,
      userId,
      ...window,
      subject,
      text: [...paragraphs, `${refund ? "Your orders" : "Your dashboard"}: ${page}`].join("\n\n"),
    };
  });
}

const COHORT = {
  id: true,
  name: true,
  course: { select: { product: { select: { title: true } } } },
} satisfies Prisma.CohortSelect;
const nameForEmail = (cohort: Prisma.CohortGetPayload<{ select: typeof COHORT }>) =>
  `${titleForEmail(cohort.course.product.title)}, ${titleForEmail(cohort.name)}`;

/**
 * The newest move of a cohort, to everybody who was in it then and still is. Until it starts, and for the 7 days in which
 * each of them can ask for a refund, also when it has started by then.
 */
export async function cohortMovedEmails(now: Date, only?: Only): Promise<NewReminder[]> {
  const moves = await db.cohortMove.findMany({
    where: {
      id: only?.aboutId,
      createdAt: since(now),
      OR: [{ toStartsAt: { gt: now } }, { createdAt: { gt: new Date(now.getTime() - MOVE_NOTICE_MS) } }],
      cohort: { status: { not: "CANCELLED" } },
    },
    include: { cohort: { select: { ...COHORT, moves: { orderBy: { createdAt: "desc" }, take: 1 } } } },
  });
  const found: NewReminder[] = [];
  for (const move of moves) {
    const window = mailWindow(move.createdAt, now, nextMomentMoved(move, move.createdAt));
    if (!window || move.cohort.moves[0]?.id !== move.id) continue;
    const still = new Set((await peopleInCohort(db, move.cohortId, now, only)).map((p) => p.userId));
    const then = await peopleInCohort(db, move.cohortId, move.createdAt, only);
    const people = then.filter((p) => still.has(p.userId));
    const words = (refund: SeatRefund | null) => ({
      subject: `New start on ${formatIstDate(move.toStartsAt)}: ${nameForEmail(move.cohort)}`,
      paragraphs: [`The start of “${nameForEmail(move.cohort)}” was moved.`, ...movedWords(move, refund)],
    });
    found.push(
      ...(await emailsAbout("cohort-moved", move.id, window, people, now, (refund) =>
        // Cancelled since the moves were read: the email about that says what holds.
        refund?.terms.why === "COHORT_CANCELLED" ? null : words(refund),
      )),
    );
  }
  return found;
}

export async function cohortCancelledEmails(now: Date, only?: Only): Promise<NewReminder[]> {
  const cohorts = await db.cohort.findMany({
    where: { id: only?.aboutId, status: "CANCELLED", cancelledAt: since(now) },
    select: { ...COHORT, startsAt: true, cancelledAt: true, cancelReason: true },
  });
  const found: NewReminder[] = [];
  for (const cohort of cohorts) {
    const window = mailWindow(cohort.cancelledAt!, now, await nextMomentCancelled(db, cohort, cohort.cancelledAt!));
    if (!window) continue;
    // The studio typed it, so it gets no link and no line breaks in an email of ours.
    const reason = sanitizeName(cohort.cancelReason!, "(none given)", 500);
    found.push(
      ...(await emailsAbout(
        "cohort-cancelled",
        cohort.id,
        window,
        await peopleInCohort(db, cohort.id, cohort.cancelledAt!, only),
        now,
        (refund) => ({
          subject: `Cancelled: ${nameForEmail(cohort)}`,
          paragraphs: [`“${nameForEmail(cohort)}” was cancelled.`, ...cancelledWords(reason, refund)],
        }),
      )),
    );
  }
  return found;
}
