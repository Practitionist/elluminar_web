import "server-only";

import type { ConsentDecision, ConsentPurpose } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { assertConsentScope, isConsentGranted } from "@/lib/consent/current";
import { db } from "@/lib/db";

/**
 * The only writer of `NoticeVersion`, `ConsentRecord` and `User.adultConfirmedAt`. What people were
 * shown and what they answered are both kept for good (the database refuses to change either), so
 * "what did this person agree to, and when" always has an answer. Withdrawing is a new record.
 *
 * Callers pass the signed-in person's own id; nobody consents for someone else.
 */

type Client = Prisma.TransactionClient | typeof db;

/** Publishes the next version of a notice. Earlier versions stay, because people agreed to them. */
export async function publishNotice(input: {
  purpose: ConsentPurpose;
  body: string;
  language?: string;
}) {
  const language = input.language ?? "en";
  const body = input.body.trim();
  if (!body) throw new Error("a notice needs its text");
  const latest = await db.noticeVersion.findFirst({
    where: { purpose: input.purpose, language },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  // Two people publishing at once collide on (purpose, language, version), and the second is refused.
  return db.noticeVersion.create({
    data: { purpose: input.purpose, language, version: (latest?.version ?? 0) + 1, body },
  });
}

/** The version to show now, or null when the purpose has no published notice. */
export async function currentNotice(purpose: ConsentPurpose, language = "en") {
  return db.noticeVersion.findFirst({
    where: { purpose, language },
    orderBy: { version: "desc" },
  });
}

/**
 * Records a person's answer to the notice they were shown. The notice id comes from the form, so it
 * is checked to be a notice for this purpose; the database enforces the same with a foreign key.
 */
export async function recordConsent(
  client: Client,
  input: {
    userId: string;
    purpose: ConsentPurpose;
    noticeVersionId: string;
    decision: ConsentDecision;
    liveSessionId?: string | null;
  },
) {
  const liveSessionId = input.liveSessionId ?? null;
  assertConsentScope(input.purpose, liveSessionId);
  const notice = await client.noticeVersion.findFirst({
    where: { id: input.noticeVersionId, purpose: input.purpose },
    select: { id: true },
  });
  if (!notice) throw new Error("unknown notice for this purpose");
  return client.consentRecord.create({
    data: {
      userId: input.userId,
      purpose: input.purpose,
      noticeVersionId: notice.id,
      decision: input.decision,
      liveSessionId,
    },
  });
}

/**
 * Withdraws consent, against the notice it was last given to. Withdrawing what was never given
 * records nothing, so it is safe to call from any "turn off" control.
 */
export async function withdrawConsent(input: {
  userId: string;
  purpose: ConsentPurpose;
  liveSessionId?: string | null;
}): Promise<boolean> {
  const answers = await answersOf(db, input);
  const latest = answers[0];
  if (!latest || !isConsentGranted(answers)) return false;
  await recordConsent(db, {
    ...input,
    noticeVersionId: latest.noticeVersionId,
    decision: "WITHDRAWN",
  });
  return true;
}

/** Whether a person's latest answer is a yes. No answer is a no. */
export async function hasConsent(input: {
  userId: string;
  purpose: ConsentPurpose;
  liveSessionId?: string | null;
}): Promise<boolean> {
  return isConsentGranted(await answersOf(db, input));
}

/** The people who agreed to this session being recorded. Everyone else must not be in a recording. */
export async function recordingConsentedUserIds(liveSessionId: string): Promise<string[]> {
  const records = await db.consentRecord.findMany({
    where: { purpose: "SESSION_RECORDING", liveSessionId },
    select: { userId: true, decision: true, recordedAt: true },
  });
  const byUser = Map.groupBy(records, (r) => r.userId);
  return [...byUser].filter(([, answers]) => isConsentGranted(answers)).map(([userId]) => userId);
}

/** Records that a person confirmed being 18 or older. The first confirmation stands. */
export async function confirmAdulthood(userId: string, now = new Date()): Promise<boolean> {
  const { count } = await db.user.updateMany({
    where: { id: userId, adultConfirmedAt: null },
    data: { adultConfirmedAt: now },
  });
  return count === 1;
}

function answersOf(
  client: Client,
  input: { userId: string; purpose: ConsentPurpose; liveSessionId?: string | null },
) {
  const liveSessionId = input.liveSessionId ?? null;
  assertConsentScope(input.purpose, liveSessionId);
  return client.consentRecord.findMany({
    where: { userId: input.userId, purpose: input.purpose, liveSessionId },
    orderBy: { recordedAt: "desc" },
  });
}
