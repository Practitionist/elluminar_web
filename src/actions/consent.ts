"use server";

import { z } from "zod";

import { recordAdultAcceptance } from "@/lib/consent";
import { ActionError, unconfirmedActionClient } from "@/lib/safe-action";

/** The age gate's "yes". A "no" is never sent: nothing is recorded for it. */
export const confirmAge = unconfirmedActionClient
  .inputSchema(z.object({ isAdult: z.literal(true), acceptTerms: z.literal(true) }))
  .action(async ({ ctx }) => {
    // Nobody consents for someone else, staff impersonating an account included.
    if ((ctx.session.session as { impersonatedBy?: string | null }).impersonatedBy) {
      throw new ActionError("Only the account's owner can confirm this.");
    }
    await recordAdultAcceptance(ctx.session.user.id);
    return { ok: true };
  });
