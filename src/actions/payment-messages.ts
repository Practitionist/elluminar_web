"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { closeMessage, retryMessage } from "@/lib/commerce/failed-messages";
import { CLOSE_NOTE_MAX, CLOSE_NOTE_MIN } from "@/lib/commerce/message-words";
import { ActionError, adminActionClient } from "@/lib/safe-action";

const GONE = "This message is not waiting any more, or it came from the other payment account (test or live). Reload the page.";

/** Staff let the handler try a payment message once more. */
export const retryPaymentMessage = adminActionClient
  .inputSchema(z.object({ eventId: z.uuid() }))
  .action(async ({ parsedInput: { eventId }, ctx }) => {
    const outcome = await retryMessage({ staffId: ctx.session.user.id, eventId });
    if (!outcome) throw new ActionError(GONE);
    revalidatePath("/admin/payment-messages");
    return { outcome };
  });

/** Staff say that nothing is left to do about a payment message, and why. */
export const closePaymentMessage = adminActionClient
  .inputSchema(
    z.object({
      eventId: z.uuid(),
      /** The number of tries staff saw. */
      attempts: z.number().int(),
      note: z.string().trim().min(CLOSE_NOTE_MIN).max(CLOSE_NOTE_MAX),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    if (!(await closeMessage({ staffId: ctx.session.user.id, ...parsedInput }))) throw new ActionError(GONE);
    revalidatePath("/admin/payment-messages");
    return { ok: true };
  });
