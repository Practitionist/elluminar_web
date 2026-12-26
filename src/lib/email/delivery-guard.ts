/**
 * Whether a message may leave the building. Pure (no env, no vendor), so the
 * rules are unit-tested; `sendEmail` in `./index.ts` is the one caller.
 *
 * Why a guard at all: preview databases (the `dev` branch included)
 * can hold real addresses, so a preview that mails "every user" may mail real people; and
 * a deploy with no Resend key used to print password-reset and verification
 * links into the server log.
 */

export type EmailDeliveryMode = "live" | "allowlist" | "log";

export type DeliveryPlan =
  /** Hand the message to Resend. */
  | { action: "send" }
  /** Allowlist mode, recipient not on it: drop it, logging only the domain. */
  | { action: "hold"; recipientDomain: string }
  /** Do not send; log recipient and subject, and the body only when `includeBody`. */
  | { action: "log"; includeBody: boolean }
  /** It should be sent and cannot be: fail loudly. */
  | { action: "refuse-not-configured" };

/**
 * The mode when `EMAIL_DELIVERY_MODE` is unset: live only on the production
 * deploy; local development with no key just logs (so sign-up and reset can
 * be exercised); everywhere else the allowlist.
 */
export function defaultDeliveryMode(input: {
  isProductionDeploy: boolean;
  nodeEnv: string | undefined;
  hasApiKey: boolean;
}): EmailDeliveryMode {
  if (input.isProductionDeploy) return "live";
  if (input.nodeEnv === "development" && !input.hasApiKey) return "log";
  return "allowlist";
}

// Exactly one bare address, so a list or a display name cannot borrow an
// allowed domain from a later `@`.
const SINGLE_ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+$/;

function domainOf(address: string) {
  return address.slice(address.lastIndexOf("@") + 1);
}

/** Entries are exact addresses or `@domain`; comparison is case-insensitive. */
export function parseAllowlist(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowlisted(to: string, allowlist: readonly string[]): boolean {
  const address = to.trim().toLowerCase();
  if (!SINGLE_ADDRESS.test(address)) return false;
  const domain = domainOf(address);
  return allowlist.some((entry) =>
    entry.startsWith("@") ? domain === entry.slice(1) : address === entry,
  );
}

export function planDelivery(input: {
  mode: EmailDeliveryMode;
  to: string;
  allowlist: readonly string[];
  hasApiKey: boolean;
  nodeEnv: string | undefined;
}): DeliveryPlan {
  const localDev = input.nodeEnv === "development";
  if (input.mode === "log") return { action: "log", includeBody: localDev };
  if (input.mode === "allowlist" && !isAllowlisted(input.to, input.allowlist)) {
    const address = input.to.trim().toLowerCase();
    return {
      action: "hold",
      recipientDomain: SINGLE_ADDRESS.test(address) ? domainOf(address) : "(invalid)",
    };
  }
  if (input.hasApiKey) return { action: "send" };
  // Should go out and cannot. Only a developer's own machine may fall back to
  // the log, and only there may the body (with its links) be printed.
  return localDev ? { action: "log", includeBody: true } : { action: "refuse-not-configured" };
}
