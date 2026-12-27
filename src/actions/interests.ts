"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";

import { getSession } from "@/lib/auth/session";
import { addForAddress, addForUser, removeForUser } from "@/lib/interests/entries";
import { cohortOf, findOffer, isOpen, offerPath, seatBlocker } from "@/lib/interests/offer";
import { askNow } from "@/lib/reminders";
import { ActionError, actionClient, authActionClient, rateLimit } from "@/lib/safe-action";

const itemSchema = z.object({ productId: z.uuid(), cohortId: z.uuid().nullable() });

/**
 * Somebody wants to hear when a course, a seat in a full cohort or a project can be had. Signed in, that is all. A visitor's
 * address gets one email that asks whether they want this. The answer is the same for every address, and the email is sent
 * after it, so neither the words nor the time tell who has an account.
 */
export const notifyMe = actionClient
  .use(rateLimit("notify-me"))
  .inputSchema(
    itemSchema.extend({
      email: z.email("Enter your email address.").max(200).toLowerCase().optional(),
      /** Hidden from people. A program that fills in every field fills in this one too. */
      leaveEmpty: z.string().max(500).optional(),
    }),
  )
  .action(async ({ parsedInput: { email, leaveEmpty, ...item } }) => {
    if (leaveEmpty) throw new ActionError("That could not be sent. Reload the page and try again.");
    const offer = await findOffer(item.productId);
    if (!offer || (item.cohortId && !cohortOf(offer, item.cohortId))) {
      throw new ActionError("This is not offered any more.");
    }
    const waits = item.cohortId ? (await seatBlocker(item.cohortId)) === "full" : !(await isOpen(offer));
    if (!waits) throw new ActionError("You can get it now. Reload the page.");

    const session = await getSession();
    if (session) {
      if (!(await addForUser(session.user, item))) {
        throw new ActionError("We wrote to you about this in the last 24 hours. You can ask again tomorrow.");
      }
      revalidatePath(offerPath(offer));
      return { state: "waiting" as const };
    }
    if (!email) throw new ActionError("Enter your email address.");
    const waiterKey = await addForAddress(email, item);
    after(() => askNow(waiterKey));
    return { state: "asked" as const };
  });

/** Someone signed in takes it back. Safe to repeat. */
export const stopNotifyMe = authActionClient.inputSchema(itemSchema).action(async ({ parsedInput, ctx }) => {
  await removeForUser(ctx.session.user.id, parsedInput);
  const offer = await findOffer(parsedInput.productId);
  if (offer) revalidatePath(offerPath(offer));
  return { ok: true };
});
