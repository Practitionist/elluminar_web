"use server";

import { z } from "zod";

import { recordAdultAcceptance, setNamePublic } from "@/lib/consent";
import { removeUnconfirmedAccount } from "@/lib/consent/remove-unconfirmed";
import { mayAgreeToNaming } from "@/lib/content-names";
import { db } from "@/lib/db";
import { ActionError, ownerActionClient, unconfirmedActionClient } from "@/lib/safe-action";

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

/** A mentor chooses whether public credential pages name them. */
export const chooseMentorNamePublic = ownerActionClient
  .inputSchema(z.object({ show: z.boolean() }))
  .action(async ({ parsedInput, ctx }) => {
    const userId = ctx.session.user.id;
    const mentor = await db.mentorProfile.findUnique({ where: { userId }, select: { id: true } });
    if (!mentor) throw new ActionError("Only a mentor can choose this.");
    await setNamePublic(userId, "MENTOR_NAME_PUBLIC", parsedInput.show);
    return { ok: true };
  });

/** An instructor or author chooses whether the pages of their courses and projects name them. */
export const chooseContentNamePublic = ownerActionClient
  .inputSchema(z.object({ show: z.boolean() }))
  .action(async ({ parsedInput, ctx }) => {
    const userId = ctx.session.user.id;
    if (parsedInput.show && !(await mayAgreeToNaming(userId))) {
      throw new ActionError("Only an instructor or author can choose this.");
    }
    await setNamePublic(userId, "CONTENT_NAME_PUBLIC", parsedInput.show);
    return { ok: true };
  });

/** A student chooses whether the public page of their project credential shows the scores. */
export const chooseScoresPublic = ownerActionClient
  .inputSchema(z.object({ credentialId: z.uuid(), show: z.boolean() }))
  .action(async ({ parsedInput, ctx }) => {
    const { count } = await db.credential.updateMany({
      where: { id: parsedInput.credentialId, userId: ctx.session.user.id, kind: "PROJECT" },
      data: { showScores: parsedInput.show },
    });
    if (count !== 1) throw new ActionError("Credential not found.");
    return { ok: true };
  });
