import "server-only";

import { after } from "next/server";

import { sendInvitationEmail } from "@/lib/auth/organizations";

export type InvitationMail = Parameters<typeof sendInvitationEmail>[0];

/** The mail provider allows a few requests a second per account; stay under it. */
const BATCH_SIZE = 4;
const BATCH_INTERVAL_MS = 1_100;

/**
 * Sends invitations in small batches with a pause between them. One failure never stops the rest:
 * the invitation row exists, and an owner can resend it from the roster or team page.
 */
export async function sendInvitationsPaced(
  mail: InvitationMail[],
  deps: {
    send?: (m: InvitationMail) => Promise<unknown>;
    wait?: (ms: number) => Promise<unknown>;
  } = {},
): Promise<{ sent: number; failed: number }> {
  const send = deps.send ?? sendInvitationEmail;
  const wait = deps.wait ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  let sent = 0;
  for (let i = 0; i < mail.length; i += BATCH_SIZE) {
    if (i > 0) await wait(BATCH_INTERVAL_MS);
    const results = await Promise.allSettled(mail.slice(i, i + BATCH_SIZE).map((m) => send(m)));
    sent += results.filter((r) => r.status === "fulfilled").length;
  }
  return { sent, failed: mail.length - sent };
}

/**
 * Sends after the response, so nobody waits for a long roster. `ROSTER_MAX_ROWS` bounds one import
 * to under a minute of sending. Addresses are personal data: only the count is logged.
 */
export function queueInvitationEmails(mail: InvitationMail[]) {
  if (mail.length === 0) return;
  after(async () => {
    const { failed } = await sendInvitationsPaced(mail);
    if (failed > 0) console.error(`[invitations] ${failed} of ${mail.length} emails failed`);
  });
}
