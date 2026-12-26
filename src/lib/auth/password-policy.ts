import { createHash } from "node:crypto";

import { MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT_MESSAGE } from "@/lib/auth/password-rules";
import { captureExceptionThrottled } from "@/lib/observability/throttled-capture";

/** The longest the breach check may hold up a sign-up or a reset. */
const BREACH_CHECK_TIMEOUT_MS = 2000;

export const BREACHED_PASSWORD_MESSAGE =
  "This password has appeared in a data breach on another site, so it is easy to guess. Choose a different one.";

/** Whether Have I Been Pwned lists the password. Only the first 5 characters of its SHA-1 are sent. */
async function isBreached(password: string): Promise<boolean> {
  const sha1 = createHash("sha1").update(password).digest("hex").toUpperCase();
  const response = await fetch(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`, {
    // Pads the answer with made-up entries counted 0, so its size gives nothing away.
    headers: { "Add-Padding": "true" },
    signal: AbortSignal.timeout(BREACH_CHECK_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`breached-password service answered ${response.status}`);
  return (await response.text()).split("\n").some((line) => {
    const [suffix, count] = line.trim().split(":");
    return suffix === sha1.slice(5) && Number(count) > 0;
  });
}

/**
 * Why a new password is refused, in words for the person choosing it, or null when it is fine.
 *
 * better-auth's own `haveIBeenPwned` plugin refuses every password while the service is down. This
 * lets it through and reports: the check is hygiene, not authentication.
 */
export async function newPasswordProblem(password: string): Promise<string | null> {
  if (password.length < MIN_PASSWORD_LENGTH) return PASSWORD_TOO_SHORT_MESSAGE;
  try {
    return (await isBreached(password)) ? BREACHED_PASSWORD_MESSAGE : null;
  } catch (err) {
    captureExceptionThrottled("auth-breached-password:unavailable", err, {
      level: "warning",
      tags: { area: "auth-breached-password" },
    });
    return null;
  }
}
