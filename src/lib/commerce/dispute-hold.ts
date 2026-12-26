import "server-only";

import { Prisma } from "@/generated/prisma/client";
import type { ProviderMode } from "@/generated/prisma/enums";

type Tx = Prisma.TransactionClient;

/**
 * While a dispute holds, no refund starts on its payment and the seller's share of it is not paid out:
 * it is undecided, lost and not yet reversed, or waiting for a person. The two forms below must agree.
 */
export const HOLDING_DISPUTE_WHERE = {
  OR: [
    { status: { in: ["OPEN", "UNDER_REVIEW"] } },
    { status: "LOST", settledAt: null },
    { staffReason: { not: null } },
  ],
} satisfies Prisma.PaymentDisputeWhereInput;

/** The same rule for a `payment_disputes` row called `d`. */
export const HOLDING_DISPUTE_SQL = Prisma.sql`(
  d."status" IN ('OPEN', 'UNDER_REVIEW')
  OR (d."status" = 'LOST' AND d."settled_at" IS NULL)
  OR d."staff_reason" IS NOT NULL
)`;

/**
 * Takes the payment's row lock. Starting a refund and applying a dispute both take it first, so each
 * sees the other. Returns the id, or null when no payment matches.
 */
export async function lockPayment(
  tx: Tx,
  payment: { id: string } | { providerPaymentRef: string; mode: ProviderMode },
): Promise<string | null> {
  const [row] =
    "id" in payment
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"::text AS "id" FROM "payments" WHERE "id" = ${payment.id}::uuid FOR NO KEY UPDATE`
      : await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"::text AS "id" FROM "payments"
          WHERE "provider" = 'RAZORPAY' AND "provider_payment_ref" = ${payment.providerPaymentRef}
            AND "mode"::text = ${payment.mode}
          FOR NO KEY UPDATE`;
  return row?.id ?? null;
}

/** Whether a dispute stops refunds of this payment, and whether the bank has already taken the money. */
export async function refundHold(
  tx: Pick<Tx, "paymentDispute">,
  paymentId: string,
): Promise<"undecided" | "lost" | null> {
  const holding = await tx.paymentDispute.findMany({
    where: { paymentId, ...HOLDING_DISPUTE_WHERE },
    select: { status: true },
  });
  if (holding.length === 0) return null;
  return holding.some((d) => d.status === "LOST") ? "lost" : "undecided";
}
