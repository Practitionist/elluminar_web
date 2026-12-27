import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { HOLDING_DISPUTE_WHERE } from "@/lib/commerce/dispute-hold";
import { WAITING } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import { HOLDING_REFUND_WHERE } from "@/lib/learning/project-runs";
import { parseRazorpayEvent } from "@/lib/payments/razorpay-event-schema";
import { keptSince } from "@/lib/retention";

const BATCH = 200;
const RUN_BUDGET_MS = 60_000;

/** The provider's own ids of what a message is about. A body that cannot be read names nothing. */
function refsOf(rawBody: string): string[] {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return [];
  }
  const parsed = parseRazorpayEvent(body);
  if (!parsed.ok) return [];
  const { payment, order, refund, dispute } = parsed.payload.payload ?? {};
  return [
    payment?.entity?.id,
    payment?.entity?.order_id,
    order?.entity?.id,
    refund?.entity?.payment_id,
    dispute?.entity?.payment_id,
  ].filter((ref) => ref != null);
}

const COMPLAINING = { complaints: { some: { status: { in: [...WAITING] } } } } satisfies Prisma.UserWhereInput;

/** Which of these payments and provider orders still have something open: a refund, a dispute or their buyer's complaint. */
async function openRefs(refs: string[]): Promise<Set<string>> {
  const [payments, disputes] = await Promise.all([
    db.payment.findMany({
      where: {
        provider: "RAZORPAY",
        AND: [
          { OR: [{ providerPaymentRef: { in: refs } }, { providerOrderRef: { in: refs } }] },
          {
            OR: [
              { refunds: { some: HOLDING_REFUND_WHERE } },
              { order: { user: COMPLAINING } },
              { subscription: { user: COMPLAINING } },
            ],
          },
        ],
      },
      select: { providerPaymentRef: true, providerOrderRef: true },
    }),
    // By the provider's reference: a dispute can be about a payment we do not have.
    db.paymentDispute.findMany({
      where: { providerPaymentRef: { in: refs }, ...HOLDING_DISPUTE_WHERE },
      select: { providerPaymentRef: true, payment: { select: { providerOrderRef: true } } },
    }),
  ]);
  return new Set(
    [
      ...payments.flatMap((p) => [p.providerPaymentRef, p.providerOrderRef]),
      ...disputes.flatMap((d) => [d.providerPaymentRef, d.payment?.providerOrderRef]),
    ].filter((ref) => ref != null),
  );
}

/**
 * Empties the text of old messages from the payment provider, which holds names, emails and phone numbers of buyers. The
 * row stays, so a message that comes again is still known. One that failed keeps its text until it has been handled,
 * because it can only be repeated from that text. Safe to repeat, and to stop halfway.
 */
export async function emptyOldPaymentMessages(now = new Date()) {
  const startedAt = Date.now();
  const result = { paymentMessagesEmptied: 0, paymentMessagesHeld: 0 };
  let lastId: string | undefined;
  while (Date.now() - startedAt < RUN_BUDGET_MS) {
    const batch = await db.webhookEvent.findMany({
      where: {
        provider: "RAZORPAY",
        status: { in: ["PROCESSED", "SKIPPED"] },
        processedAt: { lt: keptSince("paymentMessages", now) },
        rawBody: { not: "" },
        // Past the ones that were left alone, so that they never hold back the rest.
        id: lastId ? { gt: lastId } : undefined,
      },
      orderBy: { id: "asc" },
      take: BATCH,
      select: { id: true, rawBody: true },
    });
    if (batch.length === 0) break;
    lastId = batch.at(-1)!.id;
    const messages = batch.map(({ id, rawBody }) => ({ id, refs: refsOf(rawBody) }));
    const open = await openRefs(messages.flatMap((m) => m.refs));
    const done = messages.filter((m) => !m.refs.some((ref) => open.has(ref)));
    const { count } = await db.webhookEvent.updateMany({
      where: { id: { in: done.map((m) => m.id) }, status: { in: ["PROCESSED", "SKIPPED"] } },
      data: { rawBody: "" },
    });
    result.paymentMessagesEmptied += count;
    result.paymentMessagesHeld += messages.length - done.length;
    if (batch.length < BATCH) break;
  }
  return result;
}
