"use server";

import { z } from "zod";

import { recordAdultAcceptance } from "@/lib/consent";
import { removeUnconfirmedAccount } from "@/lib/consent/remove-unconfirmed";
import { ActionError, unconfirmedActionClient } from "@/lib/safe-action";

/** Nobody answers for someone else, staff impersonating an account included. */
function assertOwner(session: object) {
  if ((session as { impersonatedBy?: string | null }).impersonatedBy) {
    throw new ActionError("Only the account's owner can do this.");
  }
}

/** The age gate's "yes". A "no" records nothing. */
export const confirmAge = unconfirmedActionClient
  .inputSchema(z.object({ isAdult: z.literal(true), acceptTerms: z.literal(true) }))
  .action(async ({ ctx }) => {
    assertOwner(ctx.session.session);
    await recordAdultAcceptance(ctx.session.user.id);
    return { ok: true };
  });

/**
 * After a "no" at the gate: the person asks for the unconfirmed account to be deleted. `removed` is
 * false when it has records that must be kept; the page then signs out and points to support.
 */
export const deleteUnconfirmedAccount = unconfirmedActionClient
  .inputSchema(z.object({ confirm: z.literal(true) }))
  .action(async ({ ctx }) => {
    assertOwner(ctx.session.session);
    return { removed: await removeUnconfirmedAccount(ctx.session.user.id) };
  });
