"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, payoutRecipe } from "@/lib/commerce/ledger-recipes";
import {
  nextPayout,
  payoutPosition,
  SELLER_PAYOUT_WAIT_DAYS,
  unpaidEntries,
} from "@/lib/commerce/payout-eligibility";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, adminActionClient } from "@/lib/safe-action";

/**
 * A payout in two steps, because the money moves at the bank: prepare lists every entry that can be paid now and adds
 * them up, then the bank reference is entered. Each step locks the earnings account first, so two people at once take
 * turns. Automatic transfers are #57.
 */

/** Only the earnings of a seller or a mentor are paid out. */
const PAYEE_ACCOUNT = {
  kind: "EARNINGS_PAYABLE",
  ownerKind: { in: ["ORGANIZATION", "MENTOR"] },
} satisfies Prisma.LedgerAccountWhereInput;

async function lockPayeeAccount(
  tx: Prisma.TransactionClient,
  where: Prisma.LedgerAccountWhereInput,
) {
  const account = await tx.ledgerAccount.findFirst({ where: { AND: [where, PAYEE_ACCOUNT] } });
  if (!account) return null;
  await tx.$queryRaw`SELECT "id" FROM "ledger_accounts" WHERE "id" = ${account.id}::uuid FOR UPDATE`;
  return account;
}

export const preparePayout = adminActionClient
  .inputSchema(z.object({ ledgerAccountId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const payoutId = await db.$transaction(async (tx) => {
      const account = await lockPayeeAccount(tx, { id: parsedInput.ledgerAccountId });
      if (!account) throw new ActionError("Account not found.");
      // A second click, or a colleague's: the one that is waiting to be paid.
      const waiting = await tx.payout.findFirst({
        where: { accountId: account.id, status: "DRAFT" },
        select: { id: true },
      });
      if (waiting) return waiting.id;

      const entries = (await unpaidEntries(tx, [account.id], new Date())).get(account.id)!;
      const { lines, amountMinor } = nextPayout(entries);
      if (amountMinor <= 0n) {
        const { waitingMinor } = payoutPosition(entries);
        throw new ActionError(
          [
            lines.some((l) => l.amountMinor < 0n)
              ? "There is nothing to pay: what was given back or already paid is as much as what can be paid now, or more. It all goes into a later payout."
              : "There is nothing to pay yet.",
            waitingMinor > 0n
              ? `${formatMoney(waitingMinor, account.currency)} is waiting: sales under ${SELLER_PAYOUT_WAIT_DAYS} days old, disputed or being refunded, or seats whose cohort has not started or whose buyers can still ask for a refund.`
              : "",
          ]
            .join(" ")
            .trim(),
        );
      }
      const payout = await tx.payout.create({
        data: {
          accountId: account.id,
          amountMinor,
          currency: account.currency,
          status: "DRAFT",
          method: "MANUAL",
          initiatedById: ctx.session.user.id,
        },
      });
      await tx.payoutItem.createMany({
        data: lines.map((line) => ({
          payoutId: payout.id,
          accountId: account.id,
          ledgerEntryId: line.id,
          amountMinor: line.amountMinor,
        })),
      });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "payout.prepared",
        entityType: "Payout",
        entityId: payout.id,
        organizationId: account.organizationId,
        changes: [
          { field: "amountMinor", after: amountMinor.toString() },
          { field: "lines", after: String(lines.length) },
        ],
      });
      return payout.id;
    });
    revalidatePath("/admin/payouts");
    return { payoutId };
  });

/** The transfer has left the bank. A refund or dispute that came after preparing goes into the next payout. */
export const recordPayoutPaid = adminActionClient
  .inputSchema(
    z.object({
      payoutId: z.uuid(),
      /** The bank or UPI reference; it is what makes recording the same transfer twice impossible. */
      reference: z.string().trim().min(4, "Enter the bank or UPI reference.").max(120).toUpperCase(),
    }),
  )
  .action(async ({ parsedInput: { payoutId, reference }, ctx }) => {
    await db
      .$transaction(async (tx) => {
        const account = await lockPayeeAccount(tx, { payouts: { some: { id: payoutId } } });
        if (!account) throw new ActionError("Payout not found.");
        const payout = await tx.payout.findUniqueOrThrow({ where: { id: payoutId } });
        // The same click twice.
        if (payout.status === "PAID" && payout.providerRef === reference) return;
        const paid = await tx.payout.updateMany({
          where: { id: payoutId, status: "DRAFT" },
          data: {
            status: "PAID",
            providerRef: reference,
            approvedById: ctx.session.user.id,
            processedAt: new Date(),
          },
        });
        if (paid.count !== 1) {
          throw new ActionError("This payout is already paid, failed or cancelled. Reload the page.");
        }
        await postLedgerTransaction(tx, {
          kind: "PAYOUT",
          idempotencyKey: ledgerKeys.payout(payoutId),
          currency: payout.currency,
          lines: payoutRecipe({
            account: account.organizationId
              ? { owner: "ORGANIZATION", organizationId: account.organizationId, kind: "EARNINGS_PAYABLE" }
              : { owner: "MENTOR", mentorProfileId: account.mentorProfileId!, kind: "EARNINGS_PAYABLE" },
            amountMinor: payout.amountMinor,
          }),
          payoutId,
          createdById: ctx.session.user.id,
          memo: "Paid by bank transfer",
        });
        await writeAudit(tx, {
          actorId: ctx.session.user.id,
          actorKind: "ADMIN",
          action: "payout.recorded",
          entityType: "Payout",
          entityId: payoutId,
          organizationId: account.organizationId,
          changes: [{ field: "amountMinor", after: payout.amountMinor.toString() }],
        });
      })
      .catch((err) => {
        if (isUniqueViolationOn(err, "accountId", "providerRef")) {
          throw new ActionError("A payout with this reference is already recorded for this account.");
        }
        throw err;
      });
    revalidatePath("/admin/payouts");
    return { ok: true };
  });

/** A prepared payout that will not be paid: staff changed their mind, or the bank refused the transfer. */
export const releasePayout = adminActionClient
  .inputSchema(
    z.discriminatedUnion("outcome", [
      z.object({ payoutId: z.uuid(), outcome: z.literal("CANCELLED") }),
      z.object({
        payoutId: z.uuid(),
        outcome: z.literal("FAILED"),
        reason: z.string().trim().min(3, "Say what went wrong.").max(500),
      }),
    ]),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { payoutId, outcome } = parsedInput;
    await db.$transaction(async (tx) => {
      const account = await lockPayeeAccount(tx, { payouts: { some: { id: payoutId } } });
      if (!account) throw new ActionError("Payout not found.");
      const ended = await tx.payout.updateMany({
        where: { id: payoutId, status: "DRAFT" },
        data: {
          status: outcome,
          failureReason: parsedInput.outcome === "FAILED" ? parsedInput.reason : null,
        },
      });
      if (ended.count !== 1) {
        if (await tx.payout.count({ where: { id: payoutId, status: outcome } })) return;
        throw new ActionError("This payout is already paid, failed or cancelled. Reload the page.");
      }
      await tx.payoutItem.updateMany({
        where: { payoutId, releasedAt: null },
        data: { releasedAt: new Date() },
      });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: outcome === "FAILED" ? "payout.failed" : "payout.cancelled",
        entityType: "Payout",
        entityId: payoutId,
        organizationId: account.organizationId,
      });
    });
    revalidatePath("/admin/payouts");
    return { ok: true };
  });
