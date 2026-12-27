import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { MAX_EVENT_ATTEMPTS } from "@/lib/commerce/event-retry";
import { errorWords } from "@/lib/commerce/message-words";
import { PERMANENT_PREFIX, rerunStoredEvent } from "@/lib/commerce/razorpay-events";
import { db } from "@/lib/db";
import { getPaymentProvider } from "@/lib/payments";

/**
 * Messages of the payment provider that nothing repeats any more, for staff. Whether a payment, a refund or a dispute may be
 * booked is decided by the handler alone (`processRazorpayEvent`): staff can only let it try again, or say that nothing is left to do.
 */

const HOUR_MS = 3_600_000;
const SHOWN = 100;
/** The note of a closed one starts with this, in the column that held the last error. */
const CLOSED_PREFIX = "Closed by our team: ";

/** Failed for good: no retry can fix it, or every try was used. One whose last try broke off an hour ago counts too. */
export const failedForGoodWhere = (now = new Date()) =>
  ({
    provider: "RAZORPAY",
    signatureValid: true,
    OR: [
      { status: "FAILED", error: { startsWith: PERMANENT_PREFIX } },
      { status: "FAILED", attempts: { gte: MAX_EVENT_ATTEMPTS } },
      {
        status: "PROCESSING",
        attempts: { gte: MAX_EVENT_ATTEMPTS },
        lastAttemptedAt: { lt: new Date(now.getTime() - HOUR_MS) },
      },
    ],
  }) satisfies Prisma.WebhookEventWhereInput;

/** Never the text of a message: it holds the buyer's name, email and phone number. */
const LISTED = {
  id: true, eventType: true, mode: true, attempts: true, error: true, receivedAt: true, lastAttemptedAt: true, processedAt: true,
} satisfies Prisma.WebhookEventSelect;

export async function failedMessages() {
  const [failed, total, closed] = await Promise.all([
    db.webhookEvent.findMany({
      where: failedForGoodWhere(),
      orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
      take: SHOWN,
      select: LISTED,
    }),
    db.webhookEvent.count({ where: failedForGoodWhere() }),
    db.webhookEvent.findMany({
      where: { provider: "RAZORPAY", status: "SKIPPED", error: { startsWith: CLOSED_PREFIX } },
      orderBy: { processedAt: "desc" },
      take: 20,
      select: LISTED,
    }),
  ]);
  return {
    total,
    failed: failed.map(({ error, ...m }) => ({ ...m, error: errorWords(error) })),
    closed: closed.map(({ error, ...m }) => ({ ...m, note: error!.slice(CLOSED_PREFIX.length) })),
  };
}

/** Lets the handler try once more. Null when the message is not in the list any more, or belongs to the other account (test or live). */
export async function retryMessage({ staffId, eventId }: { staffId: string; eventId: string }) {
  const mode = getPaymentProvider().mode();
  if (!mode) return null;
  const event = await db.webhookEvent.findFirst({
    where: { id: eventId, mode, rawBody: { not: "" }, ...failedForGoodWhere() },
  });
  if (!event) return null;
  const outcome = await rerunStoredEvent(event, mode, (tx) =>
    writeAudit(tx, {
      actorId: staffId,
      actorKind: "ADMIN",
      action: "payment_message.retried",
      entityType: "WebhookEvent",
      entityId: eventId,
      changes: [{ field: "attempts", before: String(event.attempts), after: String(event.attempts + 1) }],
    }),
  );
  return outcome === "taken" ? null : outcome;
}

/**
 * Nothing is left to do about it. It counts as handled from now on: a delivery that comes again is ignored, and the timer
 * empties its text when its time is over (`emptyOldPaymentMessages`). False when it changed meanwhile.
 */
export async function closeMessage(input: { staffId: string; eventId: string; attempts: number; note: string }) {
  const { staffId, eventId, attempts, note } = input;
  return db.$transaction(async (tx) => {
    const { count } = await tx.webhookEvent.updateMany({
      where: { id: eventId, attempts, ...failedForGoodWhere() },
      data: { status: "SKIPPED", processedAt: new Date(), error: `${CLOSED_PREFIX}${note}` },
    });
    if (count !== 1) return false;
    await writeAudit(tx, {
      actorId: staffId,
      actorKind: "ADMIN",
      action: "payment_message.closed",
      entityType: "WebhookEvent",
      entityId: eventId,
      changes: [{ field: "attempts", after: String(attempts) }],
    });
    return true;
  });
}
