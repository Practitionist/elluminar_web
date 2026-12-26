import { randomInt } from "node:crypto";
import type { GenericEndpointContext } from "better-auth";
import { APIError, getSessionFromCtx, isAPIError } from "better-auth/api";

import { writeAudit } from "@/lib/audit";
import { isStaffRole } from "@/lib/auth/admin-access";
import { db } from "@/lib/db";

/**
 * Two-factor for platform staff: what the better-auth plugin does not do by itself. The rule that
 * staff need it is applied in `getSession` (src/lib/auth/session.ts).
 */

export const TWO_FACTOR_PATH = "/two-factor";
export const TWO_FACTOR_SETUP_PATH = "/two-factor/setup";

const ENABLE_ENDPOINT = "/two-factor/enable";
const VERIFY_TOTP_ENDPOINT = "/two-factor/verify-totp";
const VERIFY_BACKUP_CODE_ENDPOINT = "/two-factor/verify-backup-code";
const VERIFY_ENDPOINTS = [VERIFY_TOTP_ENDPOINT, VERIFY_BACKUP_CODE_ENDPOINT];

/** Per caller. `checkTwoFactorRequest` adds a limit that follows the account. */
export const TWO_FACTOR_RATE_LIMITS = {
  [VERIFY_TOTP_ENDPOINT]: { window: 60, max: 5 },
  [VERIFY_BACKUP_CODE_ENDPOINT]: { window: 60, max: 5 },
};

/**
 * Plugin endpoints that stay off. Turning two-factor off and making new backup codes need only the
 * password there; ours (src/actions/two-factor.ts) need a code and leave an audit row. The address
 * in `get-totp-uri` would let someone with the password copy the authenticator, and codes by email
 * are not offered. A unit test fails when an upgrade adds an endpoint.
 */
export const UNUSED_TWO_FACTOR_ENDPOINTS = [
  "/two-factor/disable",
  "/two-factor/generate-backup-codes",
  "/two-factor/get-totp-uri",
  "/two-factor/send-otp",
  "/two-factor/verify-otp",
];

/** Setting it up needs a sign-in this recent, so a session stolen earlier cannot do it first. */
const SETUP_SESSION_MAX_AGE_MS = 15 * 60_000;
/** A session is asked for a code again after this, however long it lives. */
const PASS_TTL_MS = 7 * 86_400_000;
/** Right and wrong codes together, for one account, wherever they are typed from. */
const ACCOUNT_LIMIT = { window: 15 * 60, max: 10 };

export function isRecentSignIn(session: { createdAt: Date }): boolean {
  return Date.now() - session.createdAt.getTime() < SETUP_SESSION_MAX_AGE_MS;
}

/** Without 0/o and 1/l/i, which are easy to mix up on paper. */
const BACKUP_CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function generateBackupCodes(): string[] {
  const part = () =>
    Array.from({ length: 5 }, () => BACKUP_CODE_ALPHABET[randomInt(BACKUP_CODE_ALPHABET.length)]).join("");
  return Array.from({ length: 10 }, () => `${part()}-${part()}`);
}

const passIdentifier = (sessionId: string) => `two-factor-passed:${sessionId}`;

/** The set-up that counts. A row that was never confirmed with a code has `verified: false`. */
const confirmedSetup = (userId: string) =>
  db.twoFactor.findFirst({ where: { userId, verified: true }, select: { id: true } });

/**
 * What a staff member still has to do before this session has staff power; null when nothing.
 *
 * A pass is a row in `verifications`, like better-auth's own trusted devices. It names the session
 * by id, which is made by the server and new for every session, and holds the id of the set-up it
 * was made with. So a session never inherits a pass, and turning two-factor off ends all of them.
 */
export async function twoFactorStep(
  userId: string,
  sessionId: string,
): Promise<"setup" | "code" | null> {
  const setup = await confirmedSetup(userId);
  if (!setup) return "setup";
  const pass = await db.verification.findFirst({
    where: {
      identifier: passIdentifier(sessionId),
      value: setup.id,
      expiresAt: { gt: new Date() },
    },
    select: { id: true },
  });
  return pass ? null : "code";
}

/** The account waiting at the code page after its password was accepted. */
async function challengedUserId(ctx: GenericEndpointContext): Promise<string | null> {
  const cookie = ctx.context.createAuthCookie("two_factor");
  const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  if (!identifier) return null;
  return (await ctx.context.internalAdapter.findVerificationValue(identifier))?.value ?? null;
}

type Consume = (
  key: string,
  rule: { window: number; max: number },
) => Promise<{ allowed: boolean }>;

/** `hooks.before`: who may set two-factor up, and how often a code may be tried. */
export async function checkTwoFactorRequest(ctx: GenericEndpointContext, consume: Consume) {
  if (ctx.path === ENABLE_ENDPOINT) {
    const current = await getSessionFromCtx(ctx);
    if (!current) return; // The endpoint answers 401.
    if (!isStaffRole((current.user as { role?: string | null }).role)) {
      throw new APIError("FORBIDDEN", { message: "Two-factor is only for platform staff." });
    }
    if (!isRecentSignIn(current.session)) {
      throw new APIError("FORBIDDEN", { message: "Sign in again before you set up two-factor." });
    }
    return;
  }
  if (!VERIFY_ENDPOINTS.includes(ctx.path)) return;
  // The plugin counts wrong codes only during a password sign-in, not in a signed-in session.
  const userId = (await getSessionFromCtx(ctx))?.user.id ?? (await challengedUserId(ctx));
  if (!userId) return;
  const { allowed } = await consume(`two-factor:${userId}`, ACCOUNT_LIMIT);
  if (!allowed) {
    throw new APIError("TOO_MANY_REQUESTS", {
      message: "Too many codes were tried. Wait 15 minutes and try again.",
    });
  }
}

/** `hooks.after`: a code was right, so the session it was typed in has passed. */
export async function recordTwoFactorPass(ctx: GenericEndpointContext) {
  if (!VERIFY_ENDPOINTS.includes(ctx.path)) return;
  if (isAPIError((ctx.context as { returned?: unknown }).returned)) return;
  // A sign-in creates a session, and so does the first code after a set-up, which replaces it.
  const before = ctx.context.session;
  const current = ctx.context.newSession ?? before;
  if (!current) return;
  const setup = await confirmedSetup(current.user.id);
  if (!setup) return;
  const justSetUp = before !== null && before.session.id !== current.session.id;

  const userId = current.user.id;
  await db.$transaction(async (tx) => {
    const identifier = passIdentifier(current.session.id);
    await tx.verification.deleteMany({ where: { identifier } });
    await tx.verification.create({
      data: { identifier, value: setup.id, expiresAt: new Date(Date.now() + PASS_TTL_MS) },
    });
    if (justSetUp) {
      await writeAudit(tx, {
        actorUserId: userId,
        actorKind: "ADMIN",
        action: "user.two_factor.enabled",
        entityType: "User",
        entityId: userId,
      });
    }
  });
}
