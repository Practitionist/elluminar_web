import { createHash } from "node:crypto";

import { Resend } from "resend";

import { env } from "@/env";
import { deployContext } from "@/lib/deploy-context";
import { defaultDeliveryMode, parseAllowlist, planDelivery } from "@/lib/email/delivery-guard";
import { renderEmail, type EmailContent } from "@/lib/email/layout";
import { EmailRefusedError, isRefusal } from "@/lib/email/refused";
import type { FixedEmailKind, StoppableEmailKind } from "@/lib/notices/kinds";
import type { StopLinks } from "@/lib/notices/stop-links";
import {
  captureExceptionThrottled,
  captureMessageThrottled,
} from "@/lib/observability/throttled-capture";

/** Every email has a kind (`src/lib/notices/kinds.ts`), and one that can be stopped says where. */
type SendEmailInput = Omit<EmailContent, "stopUrl"> & {
  to: string;
  subject: string;
} & ({ kind: FixedEmailKind; stop?: undefined } | { kind: StoppableEmailKind; stop: StopLinks });

/** A message that should have been sent could not be: no Resend key on a deploy. */
export class EmailNotConfiguredError extends EmailRefusedError {
  constructor() {
    super("Email is not configured (RESEND_API_KEY is unset).");
    this.name = "EmailNotConfiguredError";
  }
}

/** A line break in a subject would start a new mail header. */
function singleLine(subject: string) {
  return subject.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
}

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

function deliveryMode() {
  return (
    env.EMAIL_DELIVERY_MODE ??
    defaultDeliveryMode({
      isProductionDeploy: deployContext() === "production",
      nodeEnv: env.NODE_ENV,
      hasApiKey: Boolean(resend),
    })
  );
}

/**
 * For a message that may be sent again after an unclear result. Resend sends one message per key for
 * 24 hours, and refuses a key that comes back with other content; so the content is part of the key.
 */
type RetrySafety = { key: string; timeoutMs: number };

/**
 * Transactional email — the one choke point every message goes through, so
 * the delivery rules in `./delivery-guard.ts` hold for all of them, and all of them look alike
 * (`./layout.ts`).
 *
 * It does not ask whether the person wants the message: the outbox does, right before it calls this, and every
 * email that can be switched off goes through the outbox.
 *
 * Throws when a message should go out and cannot (no key on a deploy, or
 * Resend refuses). Callers that send after a committed transaction catch and
 * carry on: a mail failure never rolls back money or access.
 */
export async function sendEmail(input: SendEmailInput, retry?: RetrySafety) {
  const subject = singleLine(input.subject);
  const plan = planDelivery({
    mode: deliveryMode(),
    to: input.to,
    allowlist: parseAllowlist(env.EMAIL_ALLOWLIST),
    hasApiKey: Boolean(resend),
    nodeEnv: env.NODE_ENV,
  });

  switch (plan.action) {
    case "hold":
      // The address is personal data; the domain is enough to see what happened.
      console.info(`[email:held] to=*@${plan.recipientDomain} subject="${subject}"`);
      return { id: "held" };
    case "log":
      // Bodies carry password-reset and verification links: only a developer's
      // own machine may print them.
      console.info(
        `[email:log] to=${input.to} subject="${subject}"` +
          (plan.includeBody ? `\n${input.text}` : ""),
      );
      return { id: "logged" };
    case "refuse-not-configured": {
      const error = new EmailNotConfiguredError();
      captureExceptionThrottled("email:not-configured", error, {
        level: "error",
        tags: { vendor: "resend" },
      });
      throw error;
    }
    case "send":
      break;
  }

  const message = {
    from: env.EMAIL_FROM,
    to: input.to,
    subject,
    ...renderEmail(
      subject,
      { ...input, stopUrl: input.stop?.page ?? undefined },
      env.NEXT_PUBLIC_APP_URL,
    ),
    // The mail program's own "unsubscribe" button (RFC 8058).
    ...(input.stop && {
      headers: {
        "List-Unsubscribe": `<${input.stop.oneClick}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    }),
  };
  const { data, error } = await resend!.emails.send(
    message,
    retry && {
      idempotencyKey: `${retry.key}/${createHash("sha256").update(JSON.stringify(message)).digest("hex")}`,
      signal: AbortSignal.timeout(retry.timeoutMs),
    },
  );
  if (error) {
    const words = `Email send failed: ${error.message}`;
    const sendError = isRefusal(error.statusCode) ? new EmailRefusedError(words) : new Error(words);
    // One cause (a revoked key, an unverified domain) fails every send alike.
    captureMessageThrottled("email:send-failed", sendError.message, {
      level: "error",
      tags: { vendor: "resend", resendError: error.name },
    });
    throw sendError;
  }
  return data!;
}
