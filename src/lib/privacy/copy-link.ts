import "server-only";

import { createHmac } from "node:crypto";

import { z } from "zod";

import { env } from "@/env";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { constantTimeEqual } from "@/lib/http-guards";
import { formatIstDateTime, isoDay, istDay } from "@/lib/ist";
import { buildCopy, copyAsText } from "@/lib/privacy/export";
import { dataRequestsOn, mailPerson } from "@/lib/privacy/requests";
import { COPY_LINK, COPY_LINK_HOURS, OUTCOME, type IdentityCheck } from "@/lib/privacy/words";
import { ActionError } from "@/lib/safe-action";

/**
 * The copy for somebody who can't sign in: staff check who it is, and a link goes to the address of the account. A link and
 * no file for staff to send, because then nobody on our side holds everything about a person, nothing of it stays in a
 * downloads folder or a mailbox, and it can only reach the address that the account proved. The copy itself is made when the
 * link's button is pressed, so it is stored nowhere and its links to files still work.
 *
 * The link is signed with the application's secret, for one request, one address and one end. It works once: the copy closes the request.
 */

const uuidSchema = z.uuid();
const HOUR = 3_600_000;

function tokenFor(requestId: string, endsAt: number, email: string): string {
  const signature = createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(`data-copy:${requestId}:${endsAt}:${email}`)
    .digest("base64url");
  return `${requestId}.${endsAt}.${signature}`;
}

/** Staff have made sure who is asking. Returns whether the email went out; if not, they can send it again. */
export async function sendCopyLink(input: { requestId: string; staffId: string; checkedBy: IdentityCheck }): Promise<boolean> {
  const { requestId, staffId, checkedBy } = input;
  if (!(await dataRequestsOn())) throw new ActionError("Turn on privacy-requests on the Flags page first.");
  const endsAt = Date.now() + COPY_LINK_HOURS * HOUR;
  const person = await db.$transaction(async (tx) => {
    const request = await tx.privacyRequest.findFirst({
      where: { id: requestId, kind: "EXPORT", status: "OPEN", user: { erasedAt: null } },
      select: { user: { select: { name: true, email: true } } },
    });
    if (!request) throw new ActionError("This request has changed. Reload the page.");
    await writeAudit(tx, {
      actorId: staffId,
      actorKind: "ADMIN",
      action: COPY_LINK_MADE,
      entityType: "PrivacyRequest",
      entityId: requestId,
      changes: [{ field: "checkedBy", after: checkedBy }],
    });
    return request.user;
  });
  const url = `${env.NEXT_PUBLIC_APP_URL}/data-copy/${tokenFor(requestId, endsAt, person.email)}`;
  return mailPerson(
    `privacy-copy/${requestId}/${endsAt}`,
    person,
    COPY_LINK.subject,
    COPY_LINK.lines(formatIstDateTime(new Date(endsAt)), url),
    { label: COPY_LINK.button, url },
  );
}

export const COPY_LINK_MADE = "privacy.copy_link_made";

/** The open request a link is for, or null: not made by us, past its end, used, or the account has another address by now. */
export async function readCopyLink(token: string, now = new Date()) {
  const [requestId = "", ends = ""] = token.split(".");
  const endsAt = Number(ends);
  if (!uuidSchema.safeParse(requestId).success || !Number.isSafeInteger(endsAt) || endsAt <= now.getTime()) return null;
  if (!(await dataRequestsOn())) return null;
  const request = await db.privacyRequest.findFirst({
    where: { id: requestId, kind: "EXPORT", status: "OPEN", user: { erasedAt: null } },
    select: { id: true, userId: true, user: { select: { email: true } } },
  });
  if (!request || !constantTimeEqual(token, tokenFor(requestId, endsAt, request.user.email))) return null;
  return { requestId: request.id, userId: request.userId };
}

/** Makes the copy and closes the request, which ends the link. Null when the link does not work, or was used a moment ago. */
export async function takeCopy(token: string, now = new Date()): Promise<{ filename: string; text: string } | null> {
  const link = await readCopyLink(token, now);
  if (!link) return null;
  const { requestId, userId } = link;
  // First, so that a failure here leaves the link as it is.
  const text = copyAsText(await buildCopy(userId, now));
  const isFirst = await db.$transaction(async (tx) => {
    const { count } = await tx.privacyRequest.updateMany({
      where: { id: requestId, status: "OPEN" },
      data: { status: "DONE", completedAt: now, outcomeNote: OUTCOME.copyByLink },
    });
    if (count !== 1) return false;
    await writeAudit(tx, {
      actorId: userId,
      actorKind: "USER",
      action: "privacy.copy_made",
      entityType: "PrivacyRequest",
      entityId: requestId,
      changes: [{ field: "way", after: "LINK" }],
    });
    return true;
  });
  return isFirst ? { filename: `my-data-${isoDay(istDay(now))}.json`, text } : null;
}
