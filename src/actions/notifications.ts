"use server";

import { z } from "zod";

import { markRead } from "@/lib/notices";
import { setChoice } from "@/lib/notices/choices";
import { isNoticeKind } from "@/lib/notices/kinds";
import { setQuietHours } from "@/lib/notices/settings";
import { ActionError, authActionClient, ownerActionClient } from "@/lib/safe-action";

export const markAllNotificationsRead = authActionClient
  .inputSchema(z.object({}))
  .action(async ({ ctx }) => {
    await markRead(ctx.session.user.id);
    return { ok: true };
  });

export const markNotificationRead = authActionClient
  .inputSchema(z.object({ id: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    await markRead(ctx.session.user.id, parsedInput.id);
    return { ok: true };
  });

/** Switches one kind of notice or email on or off. */
export const chooseNotice = ownerActionClient
  .inputSchema(
    z.object({ kind: z.string().refine(isNoticeKind), channel: z.enum(["APP", "EMAIL"]), on: z.boolean() }),
  )
  .action(async ({ parsedInput, ctx }) => {
    if (!(await setChoice({ userId: ctx.session.user.id, ...parsedInput, from: "PAGE" }))) {
      throw new ActionError("This always arrives and can't be switched off.");
    }
    return { ok: true };
  });

/** Changes the hours in which a person gets no messages, or ends them. */
export const chooseQuietHours = ownerActionClient
  .inputSchema(z.object({ quiet: z.object({ from: z.number(), until: z.number() }).nullable() }))
  .action(async ({ parsedInput, ctx }) => {
    if (!(await setQuietHours(ctx.session.user.id, parsedInput.quiet))) {
      throw new ActionError("Choose two different times, at most 16 hours apart.");
    }
    return { ok: true };
  });
