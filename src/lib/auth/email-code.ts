import { createHash } from "node:crypto";
import type { AuthContext } from "better-auth";

/** The rules of the 6-digit code that confirms a new email address. */
export const EMAIL_CODE = {
  length: 6,
  expiresInSeconds: 10 * 60,
  /** Wrong tries before a code stops working. */
  attempts: 5,
  /** New codes for one address in 24 hours, on top of the one sent at sign-up. */
  resendsPerDay: 5,
} as const;

export const SEND_CODE_PATH = "/send-verification-email";
export const VERIFY_CODE_PATH = "/email-otp/verify-email";

/** The address is hashed because the counters are kept in Redis, which holds no personal data. */
export const resendCounterKey = (email: string) =>
  `email-code:${createHash("sha256").update(email.toLowerCase()).digest("hex")}`;

/**
 * Whether the request carries the password of the account it names. Asking for a code and using one
 * both need it. Otherwise a stranger could sign up with someone else's address, wait for the owner
 * to confirm it, and get in with the password the stranger chose.
 */
export async function carriesAccountPassword(
  context: Pick<AuthContext, "internalAdapter" | "password">,
  body: { email?: unknown; password?: unknown } | undefined,
): Promise<boolean> {
  const { email, password } = body ?? {};
  if (typeof email !== "string" || typeof password !== "string") return false;
  if (password.length > context.password.config.maxPasswordLength) return false;
  const found = await context.internalAdapter.findUserByEmail(email.toLowerCase(), {
    includeAccounts: true,
  });
  const hash = found?.accounts.find((account) => account.providerId === "credential")?.password;
  if (!hash) {
    // The same work as below, so the time taken does not tell whether the account exists.
    await context.password.hash(password);
    return false;
  }
  return context.password.verify({ hash, password });
}
