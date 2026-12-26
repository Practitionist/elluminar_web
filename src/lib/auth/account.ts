import * as Sentry from "@sentry/nextjs";
import type { GenericEndpointContext } from "better-auth";
import { APIError, getSessionFromCtx, isAPIError } from "better-auth/api";

import { writeAudit } from "@/lib/audit";
import { isStaffRole } from "@/lib/auth/admin-access";
import { deriveDeviceLabel } from "@/lib/auth/device-label";
import { db } from "@/lib/db";

/**
 * What a signed-in person does to their own sign-in: the limits and records around better-auth's
 * endpoints, and the list of signed-in devices. The pages are under /account.
 */

export const CHANGE_PASSWORD_PATH = "/change-password";
const VERIFY_PASSWORD_PATH = "/verify-password";
const REQUEST_EMAIL_CHANGE_PATH = "/email-otp/request-email-change";

/** better-auth's session endpoints answer with session tokens, so the devices page replaces them. */
export const UNUSED_SESSION_ENDPOINTS = [
  "/list-sessions",
  "/revoke-other-sessions",
  "/revoke-session",
  "/revoke-sessions",
];

/** Per account, because these run from server actions, where the per-caller limit does not apply. */
const ACCOUNT_LIMITS: Record<string, { key: string; window: number; max: number; message: string }> =
  Object.fromEntries(
    [CHANGE_PASSWORD_PATH, VERIFY_PASSWORD_PATH].map((path) => [
      path,
      {
        key: "password-check",
        window: 15 * 60,
        max: 10,
        message: "Too many password attempts. Wait 15 minutes and try again.",
      },
    ]),
  );
ACCOUNT_LIMITS[REQUEST_EMAIL_CHANGE_PATH] = {
  key: "email-change",
  window: 24 * 60 * 60,
  max: 5,
  message: "You have asked to change your email too many times today. Try again tomorrow.",
};

type Consume = (
  key: string,
  rule: { window: number; max: number },
) => Promise<{ allowed: boolean }>;

/** `hooks.before`: how often one account may try its password or ask for an email-change code. */
export async function checkAccountRequest(ctx: GenericEndpointContext, consume: Consume) {
  const limit = ACCOUNT_LIMITS[ctx.path];
  if (!limit) return;
  const userId = (await getSessionFromCtx(ctx))?.user.id;
  if (!userId) return; // The endpoint answers 401.
  const { allowed } = await consume(`${limit.key}:${userId}`, limit);
  if (!allowed) throw new APIError("TOO_MANY_REQUESTS", { message: limit.message });
}

/** Deletes reset links still in somebody's inbox. */
export const resetLinksOf = (userId: string) => ({
  value: userId,
  identifier: { startsWith: "reset-password:" },
});

async function auditPassword(userId: string, role: unknown, action: string) {
  await db.$transaction(async (tx) => {
    await writeAudit(tx, {
      actorUserId: userId,
      actorKind: isStaffRole(role as string) ? "ADMIN" : "USER",
      action,
      entityType: "User",
      entityId: userId,
    });
  });
}

/** `hooks.after`: a password was changed by the person signed in. */
export async function recordPasswordChange(ctx: GenericEndpointContext) {
  if (ctx.path !== CHANGE_PASSWORD_PATH) return;
  if (isAPIError((ctx.context as { returned?: unknown }).returned)) return;
  const user = ctx.context.session?.user;
  if (!user) return;
  // The password is already changed, so a failure here is reported and not shown to the person.
  try {
    await db.verification.deleteMany({ where: resetLinksOf(user.id) });
    await auditPassword(user.id, user.role, "user.password.changed");
  } catch (err) {
    console.error("[password change record]", err);
    Sentry.captureException(err);
  }
}

/** A password was set or replaced through the emailed link. */
export async function recordPasswordReset(user: { id: string; role?: unknown }) {
  try {
    await auditPassword(user.id, user.role, "user.password.reset");
  } catch (err) {
    console.error("[password reset record]", err);
    Sentry.captureException(err);
  }
}

export type Device = { id: string; label: string; lastSeenAt: Date; isCurrent: boolean };

/** The person's signed-in devices. The token is not selected: it signs in whoever holds it. */
export async function listDevices(userId: string, currentSessionId: string): Promise<Device[]> {
  const sessions = await db.session.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { updatedAt: "desc" },
    select: { id: true, userAgent: true, updatedAt: true },
  });
  return sessions
    .map((s) => ({
      id: s.id,
      label: deriveDeviceLabel(s.userAgent),
      lastSeenAt: s.updatedAt,
      isCurrent: s.id === currentSessionId,
    }))
    .sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
}

/** `a***@example.com`: enough to recognise an address, not enough to copy it. */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
}
