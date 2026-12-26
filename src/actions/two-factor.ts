"use server";

import { isAPIError } from "better-auth/api";
import { symmetricEncrypt } from "better-auth/crypto";
import { headers } from "next/headers";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { auth } from "@/lib/auth";
import { generateBackupCodes } from "@/lib/auth/two-factor";
import { db } from "@/lib/db";
import { ActionError, authActionClient } from "@/lib/safe-action";

/**
 * Both actions take a code typed just now, from the authenticator or a backup code. It is checked by
 * better-auth's own endpoints, so the per-account limit in `checkTwoFactorRequest` counts it.
 */
const freshCodeActionClient = authActionClient
  .inputSchema(z.object({ code: z.string().trim().min(1).max(40), isBackupCode: z.boolean() }))
  .useValidated(async ({ next, parsedInput: { code, isBackupCode } }) => {
    const request = { body: { code }, headers: await headers() };
    try {
      if (isBackupCode) await auth.api.verifyBackupCode(request);
      else await auth.api.verifyTOTP(request);
    } catch (err) {
      if (isAPIError(err)) throw new ActionError(err.message);
      throw err;
    }
    return next();
  });

const NOT_SET_UP = "Two-factor is not set up on this account.";

/**
 * Turns two-factor off, also as the first step to a new phone. Every session ends, so setting it up
 * again starts from a new sign-in.
 */
export const turnOffTwoFactor = freshCodeActionClient.action(async ({ ctx }) => {
  const userId = ctx.session.user.id;
  await db.$transaction(async (tx) => {
    const { count } = await tx.twoFactor.deleteMany({ where: { userId, verified: true } });
    if (count === 0) throw new ActionError(NOT_SET_UP);
    await tx.user.update({ where: { id: userId }, data: { twoFactorEnabled: false } });
    await tx.session.deleteMany({ where: { userId } });
    await writeAudit(tx, {
      actorUserId: userId,
      actorKind: ctx.session.staff ? "ADMIN" : "USER",
      action: "user.two_factor.disabled",
      entityType: "User",
      entityId: userId,
    });
  });
  return { ok: true };
});

/** Replaces the backup codes. The new ones are in this answer and are never shown again. */
export const replaceBackupCodes = freshCodeActionClient.action(async ({ ctx }) => {
  const userId = ctx.session.user.id;
  const backupCodes = generateBackupCodes();
  // The format the plugin reads (`storeBackupCodes: "encrypted"`, its default).
  const { secretConfig } = await auth.$context;
  const encrypted = await symmetricEncrypt({ key: secretConfig, data: JSON.stringify(backupCodes) });
  await db.$transaction(async (tx) => {
    const { count } = await tx.twoFactor.updateMany({
      where: { userId, verified: true },
      data: { backupCodes: encrypted },
    });
    if (count === 0) throw new ActionError(NOT_SET_UP);
    await writeAudit(tx, {
      actorUserId: userId,
      actorKind: ctx.session.staff ? "ADMIN" : "USER",
      action: "user.two_factor.backup_codes_replaced",
      entityType: "User",
      entityId: userId,
    });
  });
  return { backupCodes };
});
