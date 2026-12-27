"use server";

import { z } from "zod";

import { browserMessagesConfigured } from "@/lib/browser-messages/config";
import { allowBrowser, endBrowser } from "@/lib/browser-messages/devices";
import { subscriptionSchema } from "@/lib/browser-messages/endpoints";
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
    z.object({ kind: z.string().refine(isNoticeKind), channel: z.enum(["APP", "EMAIL", "BROWSER"]), on: z.boolean() }),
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

/** The browser has just been allowed to show our messages, by the person who is signed in there. */
export const allowBrowserMessages = ownerActionClient
  .inputSchema(subscriptionSchema)
  .action(async ({ parsedInput, ctx }) => {
    if (!browserMessagesConfigured()) throw new ActionError("Messages in the browser are not available.");
    const { user, session } = ctx.session;
    await allowBrowser({ userId: user.id, sessionId: session.id }, parsedInput);
    return { ok: true };
  });

/** Ends messages in one of the person's own browsers. */
export const endBrowserMessages = ownerActionClient
  .inputSchema(z.object({ id: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    if (!(await endBrowser(ctx.session.user.id, parsedInput.id))) {
      throw new ActionError("This device gets no messages any more. Reload the page.");
    }
    return { ok: true };
  });
