import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { type EventEmailKind, type NewReminder, queueEmails } from "@/lib/email/outbox";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { appealableVerdictSelect, appealBlocker, appealDeadline } from "@/lib/learning/appeals";
import { currentVerdictWhere } from "@/lib/learning/verdict";
import { formatMoney } from "@/lib/money";
import { titleForEmail } from "@/lib/names";

/**
 * Email about something that has just happened and that a person must hear of. It is queued in the transaction of the event,
 * so neither exists without the other, and the next sweep sends it. Its key is the row, the moment and the day after it that it
 * is tried on, and no more days follow one that was tried, so an event is told once. As in `src/lib/reminders.ts`, each function returns what should be out at `now` and also answers "still wanted?".
 */
type FindEvents = (
  now: Date,
  only?: { aboutId: string },
  client?: Prisma.TransactionClient,
) => Promise<NewReminder[]>;

/** How long an email is still tried. The notice in the app is there at once. A time to appeal is as long. */
const TRIED_FOR_DAYS = 14;
const DAY = 24 * 3_600_000;
const page = (path: string) => `${env.NEXT_PUBLIC_APP_URL}${path}`;
const lately = (now: Date) => ({ gt: new Date(now.getTime() - TRIED_FOR_DAYS * DAY), lte: now });
/** What the notice in the app about the same event is known by (`dedupeKey`). */
export const eventNoticeKey = (kind: EventEmailKind, aboutId: string) => `${kind}:${aboutId}`;

/** An event, its moment, who hears of it, and the words. */
type Told = { aboutId: string; userId: string; at: Date; subject: string; text: string };
type FindTold = (now: Date, only: { aboutId: string } | undefined, client: Prisma.TransactionClient) => Promise<Told[]>;

/**
 * A row in the outbox lives for a day, so an event has one for each day after it, until one of them was tried. That way an
 * email that finds no place in the day's share goes out on a later one (`src/lib/learning/cohort-notices.ts` does the same).
 */
const onLaterDays =
  (kind: EventEmailKind, find: FindTold): FindEvents =>
  async (now, only, client = db) => {
    const told = (await find(now, only, client)).map(({ at, ...email }) => {
      const day = Math.floor((now.getTime() - at.getTime()) / DAY);
      const dueAt = new Date(at.getTime() + day * DAY);
      return { at, isLater: day > 0, email: { ...email, dueAt } };
    });
    const later = told.filter((t) => t.isLater);
    const over =
      later.length === 0
        ? []
        : await client.outboxEmail.findMany({
            where: {
              kind,
              aboutId: { in: later.map((t) => t.email.aboutId) },
              OR: [
                { attempts: { gt: 0 } },
                // In a daily summary that may have arrived.
                { summaryId: { not: null } },
                // Closed before its time: its reader saw the notice in the app before the daily summary.
                { status: "EXPIRED", updatedAt: { lt: db.outboxEmail.fields.usefulUntil } },
              ],
            },
            select: { aboutId: true, userId: true, aboutAt: true },
          });
    return told
      .filter(
        ({ at, isLater, email }) =>
          !isLater ||
          !over.some(
            (row) =>
              row.aboutId === email.aboutId &&
              row.userId === email.userId &&
              // About this event, and not about an earlier one of the same row.
              row.aboutAt >= at &&
              row.aboutAt < email.dueAt,
          ),
      )
      .map(({ email }) => ({
        ...email,
        noticeKey: eventNoticeKey(kind, email.aboutId),
        aboutAt: email.dueAt,
        usefulUntil: new Date(email.dueAt.getTime() + DAY),
      }));
  };

/** Says that there is a result and until when it can be appealed; never the score or the mentor's words. */
const finalMarking: FindTold = async (now, only, client) => {
  const verdicts = await client.projectReview.findMany({
    where: {
      id: only?.aboutId,
      ...currentVerdictWhere("MENTOR_FINAL"),
      completedAt: lately(now),
      projectRun: { status: { in: ["PASSED", "FAILED"] } },
    },
    select: {
      ...appealableVerdictSelect,
      projectRun: {
        select: {
          id: true,
          userId: true,
          status: true,
          project: { select: { product: { select: { title: true } } } },
        },
      },
    },
  });
  return verdicts.map((verdict) => {
    const run = verdict.projectRun;
    const at = verdict.completedAt!;
    const title = titleForEmail(run.project.product.title);
    return {
      aboutId: verdict.id,
      userId: run.userId,
      at,
      subject: `The result of your project: ${title}`,
      text: [
        `Your mentor has given the final marking of “${title}”.`,
        `See the result: ${page(`/learn/projects/${run.id}`)}`,
        ...(appealBlocker(run, verdict, now)
          ? []
          : [
              `If you don't agree with it, the time to appeal ends on ${formatIstDateTime(appealDeadline(at))}. The project page says how.`,
            ]),
      ].join("\n\n"),
    };
  });
};

const appealDecided: FindTold = async (now, only, client) => {
  const appeals = await client.verdictAppeal.findMany({
    where: { id: only?.aboutId, status: { not: "OPEN" }, decidedAt: lately(now) },
    select: {
      id: true,
      decidedAt: true,
      projectReview: {
        select: {
          projectRun: {
            select: {
              id: true,
              userId: true,
              project: { select: { product: { select: { title: true } } } },
            },
          },
        },
      },
    },
  });
  return appeals.map(({ id, decidedAt, projectReview: { projectRun: run } }) => {
    const title = titleForEmail(run.project.product.title);
    return {
      aboutId: id,
      userId: run.userId,
      at: decidedAt!,
      subject: `We decided your appeal: ${title}`,
      text: [
        `We have decided your appeal against the final marking of “${title}”.`,
        `See the decision and what happens now: ${page(`/learn/projects/${run.id}`)}`,
        "A project can be appealed once, so this decision can't be appealed.",
      ].join("\n\n"),
    };
  });
};

const refundSent: FindTold = async (now, only, client) => {
  const refunds = await client.refund.findMany({
    where: {
      id: only?.aboutId,
      status: "PROCESSED",
      processedAt: lately(now),
      orderItemId: { not: null },
    },
    select: {
      id: true,
      amountMinor: true,
      currency: true,
      processedAt: true,
      orderItem: { select: { title: true, order: { select: { userId: true, orderNo: true } } } },
    },
  });
  return refunds.map(({ id, amountMinor, currency, processedAt, orderItem }) => {
    const { title, order } = orderItem!;
    return {
      aboutId: id,
      userId: order.userId,
      at: processedAt!,
      subject: `Your refund: order #${order.orderNo}`,
      text: [
        `Your refund of ${formatMoney(amountMinor, currency)} for “${titleForEmail(title)}” was sent on ${formatIstDate(processedAt!)}. It takes 5 to 7 business days from then.`,
        `Your orders and credit notes: ${page("/learn/orders")}`,
      ].join("\n\n"),
    };
  });
};

/** Has the reason and the way to object in it, because a banned buyer cannot open the orders page. */
const refundRefused: FindTold = async (now, only, client) => {
  const refunds = await client.refund.findMany({
    where: {
      id: only?.aboutId,
      status: "REJECTED",
      decidedAt: lately(now),
      // Not one that a dispute closed: the buyer has that money.
      decidedById: { not: null },
      refusalReason: { not: null },
      orderItemId: { not: null },
    },
    select: {
      id: true,
      decidedAt: true,
      refusalReason: true,
      reason: true,
      orderItem: { select: { title: true, order: { select: { userId: true, orderNo: true } } } },
    },
  });
  return refunds.map(({ id, decidedAt, refusalReason, reason, orderItem }) => {
    const { title, order } = orderItem!;
    return {
      aboutId: id,
      userId: order.userId,
      at: decidedAt!,
      // A seat in a cancelled cohort: we asked for the refund ourselves, and there is nothing to keep.
      subject: `${reason === "COHORT_CANCELLED" ? "Your refund" : "Your refund request"} was refused: order #${order.orderNo}`,
      text: [
        reason === "COHORT_CANCELLED"
          ? `We looked at the refund for “${titleForEmail(title)}”, whose cohort was cancelled, and refused it.`
          : `We looked at your request for a refund of “${titleForEmail(title)}” and refused it. You keep what you bought.`,
        `Your orders: ${page("/learn/orders")}`,
        `Why: ${refusalReason}`,
        `If you don't agree, send us a complaint: ${page("/complaints")}. We answer it within one month.`,
      ].join("\n\n"),
    };
  });
};

export const EVENT_EMAILS: Record<EventEmailKind, FindEvents> = {
  "final-marking": onLaterDays("final-marking", finalMarking),
  "appeal-decided": onLaterDays("appeal-decided", appealDecided),
  "refund-sent": onLaterDays("refund-sent", refundSent),
  "refund-refused": onLaterDays("refund-refused", refundRefused),
};

/** Queues the email about an event in the event's own transaction. */
export async function queueEventEmail(
  tx: Prisma.TransactionClient,
  kind: EventEmailKind,
  aboutId: string,
): Promise<void> {
  await queueEmails(kind, await EVENT_EMAILS[kind](new Date(), { aboutId }, tx), tx);
}
