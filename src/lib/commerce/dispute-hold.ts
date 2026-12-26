import "server-only";

import { Prisma, type OrderItem } from "@/generated/prisma/client";
import { splitSale, type SaleSnapshot } from "@/lib/commerce/ledger-recipes";
import { isAllThatWasLeft, type SaleLeft } from "@/lib/commerce/dispute-rules";
import type { ProviderMode } from "@/generated/prisma/enums";

type Tx = Prisma.TransactionClient;

/**
 * While a dispute holds, no refund starts on its payment and the seller's share of it is not paid out:
 * it is undecided, lost and not yet reversed, or waiting for a person who has not decided. Once the sale is
 * reversed there is nothing left to hold, whatever Razorpay says later. The two forms below must agree.
 */
export const HOLDING_DISPUTE_WHERE = {
  staffDecision: null,
  settledAt: null,
  OR: [{ status: { in: ["OPEN", "UNDER_REVIEW", "LOST"] } }, { staffReason: { not: null } }],
} satisfies Prisma.PaymentDisputeWhereInput;

/** The same rule for a `payment_disputes` row called `d`. */
export const HOLDING_DISPUTE_SQL = Prisma.sql`(
  d."staff_decision" IS NULL AND d."settled_at" IS NULL
  AND (d."status" IN ('OPEN', 'UNDER_REVIEW', 'LOST') OR d."staff_reason" IS NOT NULL)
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

/** An order item with the part of its sale whose money we still have. */
export type SoldItem = { item: OrderItem; sale: SaleSnapshot };

/** What is still sold on an order (`soldItems`). */
export const stillSold = (tx: Pick<Tx, "orderItem">, orderId: string) => soldItems(tx, { orderId });

/**
 * What is still sold of the order items that match: every fulfilled item whole, and the half that a half
 * refund left with us, until a dispute takes that too.
 */
export async function soldItems(
  tx: Pick<Tx, "orderItem">,
  where: Prisma.OrderItemWhereInput,
): Promise<SoldItem[]> {
  const items = await tx.orderItem.findMany({
    where: {
      AND: where,
      OR: [
        { fulfillmentStatus: "FULFILLED" },
        {
          fulfillmentStatus: "REFUNDED",
          refunds: { some: { status: "PROCESSED", kind: "PARTIAL" } },
          ledgerTransactions: { none: { kind: "CHARGEBACK" } },
        },
      ],
    },
    orderBy: { id: "asc" },
    include: { refunds: { where: { status: "PROCESSED" }, select: { amountMinor: true } } },
  });
  return items.map(({ refunds, ...item }) => {
    const returned = refunds.reduce((sum, r) => sum + r.amountMinor, 0n);
    return { item, sale: returned > 0n ? splitSale(item, returned).kept : item };
  });
}

/** What is left of a payment after its refunds and settled disputes, and what is still sold on its order. */
export async function saleLeftOn(
  tx: Pick<Tx, "refund" | "paymentDispute" | "orderItem">,
  payment: { id: string; orderId: string | null; amountMinor: bigint },
) {
  const [refunded, settled, sold] = await Promise.all([
    tx.refund.aggregate({
      where: { paymentId: payment.id, status: "PROCESSED" },
      _sum: { amountMinor: true },
    }),
    tx.paymentDispute.aggregate({
      where: { paymentId: payment.id, settledAt: { not: null } },
      _sum: { settledMinor: true },
    }),
    payment.orderId ? stillSold(tx, payment.orderId) : [],
  ]);
  const refundedMinor = refunded._sum.amountMinor ?? 0n;
  const left: SaleLeft = {
    leftMinor: payment.amountMinor - refundedMinor - (settled._sum.settledMinor ?? 0n),
    soldMinor: sold.length > 0 ? sold.reduce((sum, { sale }) => sum + sale.totalMinor, 0n) : null,
  };
  return { ...left, sold, refundedMinor };
}

export type RefundHold =
  /** Undecided, or for a person: the refund waits. */
  | { outcome: "wait" }
  /** The bank took all that was left, so the customer already has this money. */
  | { outcome: "bank-paid" }
  /** The bank took something else. The refund waits, and staff must hear about this dispute. */
  | { outcome: "wait"; partlyLostDisputeId: string };

/** Whether, and how, a dispute stops a refund of this payment. */
export async function refundHold(
  tx: Pick<Tx, "payment" | "refund" | "paymentDispute" | "orderItem">,
  paymentId: string,
): Promise<RefundHold | null> {
  const holding = await tx.paymentDispute.findMany({
    where: { paymentId, ...HOLDING_DISPUTE_WHERE },
    select: {
      id: true,
      status: true,
      staffReason: true,
      amountDeductedMinor: true,
    },
  });
  if (holding.length === 0) return null;
  const losses = holding.filter((d) => d.status === "LOST");
  if (losses.length === 0) return { outcome: "wait" };
  const payment = await tx.payment.findUniqueOrThrow({
    where: { id: paymentId },
    select: { id: true, orderId: true, amountMinor: true },
  });
  const left = await saleLeftOn(tx, payment);
  if (losses.some((d) => isAllThatWasLeft(d.amountDeductedMinor, left)))
    return { outcome: "bank-paid" };
  const untold = losses.find((d) => d.staffReason === null);
  return untold ? { outcome: "wait", partlyLostDisputeId: untold.id } : { outcome: "wait" };
}
