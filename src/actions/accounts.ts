"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { blockAccount, unblockAccount } from "@/lib/auth/block-account";
import { BLOCK_NOTE_MAX, BLOCK_REASON_CODES } from "@/lib/auth/block-reasons";
import { ActionError, adminActionClient } from "@/lib/safe-action";

/** Staff close an account. Never their own or that of another staff member: the role goes first. */
export const blockUser = adminActionClient
  .inputSchema(
    z.object({ userId: z.uuid(), reason: z.enum(BLOCK_REASON_CODES), note: z.string().trim().max(BLOCK_NOTE_MAX) }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const staffId = ctx.session.user.id;
    if (parsedInput.userId === staffId) throw new ActionError("You can't block yourself.");
    const done = await blockAccount({ staffId, ...parsedInput });
    if (!done) {
      throw new ActionError("This account can't be blocked: it is blocked or erased already, or belongs to our own team. Take the role away first.");
    }
    revalidatePath("/admin/accounts");
    return done;
  });

/** Staff open a blocked account again. */
export const unblockUser = adminActionClient
  .inputSchema(z.object({ userId: z.uuid() }))
  .action(async ({ parsedInput: { userId }, ctx }) => {
    const done = await unblockAccount({ staffId: ctx.session.user.id, userId });
    if (!done) throw new ActionError("This account is not blocked any more. Reload the page.");
    revalidatePath("/admin/accounts");
    return done;
  });
