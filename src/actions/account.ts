"use server";

import * as Sentry from "@sentry/nextjs";
import { isAPIError } from "better-auth/api";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { env } from "@/env";
import { writeAudit } from "@/lib/audit";
import { auth } from "@/lib/auth";
import { maskEmail, resetLinksOf } from "@/lib/auth/account";
import { keepInvitationsAfterEmailChange } from "@/lib/auth/organizations";
import { isRecentSignIn } from "@/lib/auth/two-factor";
import { BRAND } from "@/lib/brand";
import { withdrawConsent } from "@/lib/consent";
import { recordOrganizationNoticeRead } from "@/lib/consent/organization-records";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { keepSeatsAfterEmailChange, takeUpWaitingSeats } from "@/lib/enterprise/roster";
import { nameProblem, sanitizeName } from "@/lib/names";
import { ActionError, ownerActionClient } from "@/lib/safe-action";

/** better-auth's refusals, in words for the person reading them. */
const AUTH_MESSAGES: Record<string, string> = {
  INVALID_PASSWORD: "That password isn't right.",
  INVALID_OTP: "That code isn't right. Use the newest email, or ask for a new code.",
  OTP_EXPIRED: "That code has expired. Ask for a new one.",
  TOO_MANY_ATTEMPTS: "Too many wrong tries. Ask for a new code.",
};

async function authCall<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (err) {
    if (isAPIError(err)) {
      throw new ActionError(AUTH_MESSAGES[String(err.body?.code)] ?? err.message);
    }
    throw err;
  }
}

const phoneSchema = z
  .string()
  .trim()
  .max(20, "That phone number is too long.")
  .refine(
    (v) => v === "" || (/^\+?[\d ()-]+$/.test(v) && /^(\D*\d){8,15}\D*$/.test(v)),
    "Enter a phone number with 8 to 15 digits, or leave it empty.",
  );

export const updateProfile = ownerActionClient
  .inputSchema(
    z.object({
      name: z
        .string()
        .max(500)
        .superRefine((name, ctx) => {
          const problem = nameProblem(name);
          if (problem) ctx.addIssue({ code: "custom", message: problem });
        }),
      phone: phoneSchema,
    }),
  )
  .action(async ({ ctx, parsedInput }) => {
    await db.user.update({
      where: { id: ctx.session.user.id },
      data: {
        name: sanitizeName(parsedInput.name, ctx.session.user.name),
        phone: parsedInput.phone || null,
      },
    });
    revalidatePath("/account", "layout");
    return { ok: true };
  });

/** Needs the current password, and signs out every other device (`recordPasswordChange` records it). */
export const changePassword = ownerActionClient
  .inputSchema(
    z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().max(128) }),
  )
  .action(async ({ parsedInput }) => {
    await authCall(
      auth.api.changePassword({
        body: { ...parsedInput, revokeOtherSessions: true },
        headers: await headers(),
      }),
    );
    // The answer holds the new session's token, which stays here: the cookie carries it.
    return { ok: true };
  });

const newEmailSchema = z.email("Enter a valid email address.").max(254).toLowerCase();

/** A staff account with two-factor set up is changed only from a session that has passed it. */
function assertTwoFactorPassed(staff: { missing: string | null } | null) {
  if (staff?.missing === "code") {
    throw new ActionError("Enter your two-factor code first: open the admin pages.");
  }
}

/**
 * Mails a code to the new address. Needs the password, or, for someone who has none, a sign-in in
 * the last 15 minutes. The answer is the same when the address already belongs to someone.
 */
export const requestEmailChange = ownerActionClient
  .inputSchema(z.object({ newEmail: newEmailSchema, password: z.string().max(128).optional() }))
  .action(async ({ ctx, parsedInput: { newEmail, password } }) => {
    const { user, session, staff } = ctx.session;
    assertTwoFactorPassed(staff);
    if (newEmail === user.email) throw new ActionError("That is already your email address.");
    const requestHeaders = await headers();
    const hasPassword = await db.account.findFirst({
      where: { userId: user.id, providerId: "credential", password: { not: null } },
      select: { id: true },
    });
    if (hasPassword) {
      if (!password) throw new ActionError("Enter your password.");
      await authCall(auth.api.verifyPassword({ body: { password }, headers: requestHeaders }));
    } else if (!isRecentSignIn(session)) {
      throw new ActionError("Sign out, sign in again, and change your email within 15 minutes.");
    }
    await authCall(
      auth.api.requestEmailChangeEmailOTP({ body: { newEmail }, headers: requestHeaders }),
    );
    return { ok: true };
  });

export const confirmEmailChange = ownerActionClient
  .inputSchema(
    z.object({
      newEmail: newEmailSchema,
      code: z.string().trim().regex(/^\d{6}$/, "Enter the 6 digits from the email."),
    }),
  )
  .action(async ({ ctx, parsedInput: { newEmail, code } }) => {
    const { user, staff } = ctx.session;
    assertTwoFactorPassed(staff);
    const oldEmail = user.email;
    // The code was mailed only after the password, and works for this account and address alone.
    await authCall(
      auth.api.changeEmailEmailOTP({ body: { newEmail, otp: code }, headers: await headers() }),
    );

    // First, so that the old address hears of it whatever happens next.
    try {
      await sendEmail({
        kind: "sign-in",
        to: oldEmail,
        subject: `Your ${BRAND.name} email address was changed`,
        text: [
          `Hi ${sanitizeName(user.name, "there")},`,
          `The email address of your ${BRAND.name} account was changed to ${maskEmail(newEmail)}. This address no longer signs you in with a password.`,
          `If this was not you, tell us now at ${env.NEXT_PUBLIC_APP_URL}/complaints.`,
        ].join("\n\n"),
        why: `You got this email because this was the email address of your ${BRAND.name} account.`,
        action: { label: "Tell us", url: `${env.NEXT_PUBLIC_APP_URL}/complaints` },
      });
    } catch (err) {
      console.error("[email change notice]", err);
      Sentry.captureException(err);
    }

    await db.$transaction(async (tx) => {
      // A reset link or another change code sent earlier must not outlive the old address.
      await tx.verification.deleteMany({ where: resetLinksOf(user.id) });
      await tx.verification.deleteMany({
        where: { identifier: { startsWith: `change-email-otp-${user.id}:` } },
      });
      await writeAudit(tx, {
        actorId: user.id,
        actorKind: staff ? "ADMIN" : "USER",
        action: "user.email.changed",
        entityType: "User",
        entityId: user.id,
      });
    });
    // The change stands whatever happens here: a waiting invitation can be sent again.
    if (user.emailVerified) {
      try {
        await keepInvitationsAfterEmailChange(user.id, oldEmail);
        await keepSeatsAfterEmailChange(user.id, oldEmail, newEmail);
      } catch (err) {
        console.error("[waiting invitations after email change]", err);
        Sentry.captureException(err);
      }
    }
    await takeUpWaitingSeats({ id: user.id, email: newEmail });
    revalidatePath("/account", "layout");
    return { ok: true };
  });

/** Signs out one other device. The owner is part of the delete, so another person's id does nothing. */
export const signOutDevice = ownerActionClient
  .inputSchema(z.object({ sessionId: z.uuid() }))
  .action(async ({ ctx, parsedInput: { sessionId } }) => {
    const { user, session, staff } = ctx.session;
    if (sessionId === session.id) throw new ActionError("Use Sign out for this device.");
    await db.$transaction(async (tx) => {
      const { count } = await tx.session.deleteMany({ where: { id: sessionId, userId: user.id } });
      if (count !== 1) throw new ActionError("That device is already signed out.");
      await writeAudit(tx, {
        actorId: user.id,
        actorKind: staff ? "ADMIN" : "USER",
        action: "user.session.revoked",
        entityType: "Session",
        entityId: sessionId,
      });
    });
    revalidatePath("/account/devices");
    return { ok: true };
  });

export const signOutOtherDevices = ownerActionClient.action(async ({ ctx }) => {
  const { user, session, staff } = ctx.session;
  const count = await db.$transaction(async (tx) => {
    const ended = await tx.session.deleteMany({
      where: { userId: user.id, id: { not: session.id } },
    });
    if (ended.count === 0) return 0;
    await writeAudit(tx, {
      actorId: user.id,
      actorKind: staff ? "ADMIN" : "USER",
      action: "user.sessions.revoked_others",
      entityType: "User",
      entityId: user.id,
    });
    return ended.count;
  });
  revalidatePath("/account/devices");
  return { count };
});

/** Adds a "withdrawn" answer; earlier answers are kept. Nothing happens if there was no yes. */
export const withdrawMarketingConsent = ownerActionClient.action(async ({ ctx }) => {
  const withdrawn = await withdrawConsent({
    userId: ctx.session.user.id,
    purpose: "MARKETING_EMAIL",
  });
  revalidatePath("/account/consent");
  return { withdrawn };
});

/** Someone already in a college or company has read the current notice of what it can see. */
export const confirmOrganizationNotice = ownerActionClient
  .inputSchema(z.object({ organizationId: z.uuid(), notice: z.string().max(64) }))
  .action(async ({ ctx, parsedInput }) => {
    const recorded = await recordOrganizationNoticeRead({
      ...parsedInput,
      userId: ctx.session.user.id,
    });
    if (!recorded) throw new ActionError("This text has changed. Reload the page to read it.");
    revalidatePath("/account/organisations");
    revalidatePath("/learn");
    return { ok: true };
  });
