"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { decideDispute, disputeForDecision } from "@/lib/commerce/dispute-decision";
import { formatMoney } from "@/lib/money";
import { ActionError, adminActionClient } from "@/lib/safe-action";

/** What Razorpay and our books say about a held dispute, and which findings staff may record. */
export const reviewHeldDispute = adminActionClient
  .inputSchema(z.object({ disputeId: z.uuid() }))
  .action(async ({ parsedInput }) => {
    const found = await disputeForDecision(parsedInput.disputeId);
    if (!found) throw new ActionError("Dispute not found or already settled.");
    const money = (minor: bigint) => formatMoney(minor, found.currency);
    return {
      books: `Our books: ${money(found.amountMinor)} disputed, ${money(found.leftMinor)} left of the ${money(found.paidMinor)} paid.`,
      razorpay: found.provider
        ? `Razorpay today: the dispute is ${found.provider.status.replace("_", " ")}, it took ${money(found.provider.deductedMinor)} for it, and ${money(found.provider.refundedMinor)} of the payment is refunded.`
        : "Razorpay could not be asked. Look at the payment in its dashboard.",
      choices: found.choices,
    };
  });

/** Records what staff found about a held dispute. Admin only; the note is required. */
export const settleHeldDispute = adminActionClient
  .inputSchema(
    z.object({
      disputeId: z.uuid(),
      decision: z.enum(["MONEY_KEPT", "MONEY_RETURNED"]),
      note: z.string().trim().min(10, "Say how you know, in a sentence.").max(1000),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const result = await decideDispute({ ...parsedInput, staffUserId: ctx.session.user.id });
    if (!result.ok) throw new ActionError(result.reason);
    revalidatePath("/admin/disputes");
    revalidatePath("/admin/payouts");
    return { ok: true };
  });
