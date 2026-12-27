import "server-only";

import { isAPIError } from "better-auth/api";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { isRecentSignIn } from "@/lib/auth/two-factor";
import { db } from "@/lib/db";
import { ActionError } from "@/lib/safe-action";

/** better-auth's refusals, in words for the person reading them. */
const AUTH_MESSAGES: Record<string, string> = {
  INVALID_PASSWORD: "That password isn't right.",
  INVALID_OTP: "That code isn't right. Use the newest email, or ask for a new code.",
  OTP_EXPIRED: "That code has expired. Ask for a new one.",
  TOO_MANY_ATTEMPTS: "Too many wrong tries. Ask for a new code.",
};

export async function authCall<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (err) {
    if (isAPIError(err)) {
      throw new ActionError(AUTH_MESSAGES[String(err.body?.code)] ?? err.message);
    }
    throw err;
  }
}

export const hasPassword = async (userId: string): Promise<boolean> =>
  (await db.account.findFirst({
    where: { userId, providerId: "credential", password: { not: null } },
    select: { id: true },
  })) !== null;

type Signed = {
  user: { id: string };
  session: { createdAt: Date };
  staff: { missing: string | null } | null;
};

/**
 * Asks again who it is, before something that a stolen session must not do: the password, or, for someone who has none, a
 * sign-in in the last 15 minutes. A staff account with two-factor set up is changed only from a session that has passed it.
 */
export async function confirmPerson({ user, session, staff }: Signed, password: string | undefined, then: string) {
  assertTwoFactorPassed(staff);
  if (await hasPassword(user.id)) {
    if (!password) throw new ActionError("Enter your password.");
    await authCall(auth.api.verifyPassword({ body: { password }, headers: await headers() }));
  } else if (!isRecentSignIn(session)) {
    throw new ActionError(`Sign out, sign in again, and ${then} within 15 minutes.`);
  }
}

export function assertTwoFactorPassed(staff: Signed["staff"]) {
  if (staff?.missing === "code") {
    throw new ActionError("Enter your two-factor code first: open the admin pages.");
  }
}
