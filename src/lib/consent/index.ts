import "server-only";

import type { ConsentDecision, ConsentPurpose } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { assertConsentScope, isConsentGranted } from "@/lib/consent/current";
import {
  CONTENT_NAME_NOTICE,
  MENTOR_NAME_NOTICE,
  PORTFOLIO_NOTICE,
  PRIVACY_NOTICE,
  REVIEW_NAME_NOTICE,
  TERMS_NOTICE,
} from "@/lib/consent/notices";
import { db } from "@/lib/db";
import { isUniqueViolationOn } from "@/lib/prisma-error";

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
    organizationId?: string | null;
    /** Left out: now. */
    recordedAt?: Date;
  },
) {
  const liveSessionId = input.liveSessionId ?? null;
  const organizationId = input.organizationId ?? null;
  assertConsentScope(input.purpose, liveSessionId, organizationId);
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
      organizationId,
      recordedAt: input.recordedAt,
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
}, client: Client = db): Promise<boolean> {
  const answers = await answersOf(client, input);
  const latest = answers[0];
  if (!latest || !isConsentGranted(answers)) return false;
  await recordConsent(client, {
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

/** Which of these people's latest answer is a yes, for a purpose that is agreed to for the account. */
export async function consentedUserIds(
  userIds: string[],
  purpose: ConsentPurpose,
  client: Client = db,
): Promise<Set<string>> {
  assertConsentScope(purpose, null);
  if (userIds.length === 0) return new Set();
  const records = await client.consentRecord.findMany({
    where: { purpose, userId: { in: userIds } },
    select: { userId: true, decision: true, recordedAt: true },
  });
  const byUser = Map.groupBy(records, (r) => r.userId);
  return new Set(
    [...byUser].filter(([, answers]) => isConsentGranted(answers)).map(([userId]) => userId),
  );
}

const NAME_NOTICES = {
  /** A mentor's name on public credentials. */
  MENTOR_NAME_PUBLIC: MENTOR_NAME_NOTICE,
  /** An instructor's or author's name on the pages of their courses and projects. */
  CONTENT_NAME_PUBLIC: CONTENT_NAME_NOTICE,
  /** A person's short name on their reviews. */
  REVIEW_NAME_PUBLIC: REVIEW_NAME_NOTICE,
  /** A person's portfolio page, which shows more than the name. */
  PORTFOLIO_PUBLIC: PORTFOLIO_NOTICE,
} as const;
type NamePurpose = keyof typeof NAME_NOTICES;

/** The words a person agrees to when they show their name, to pass to `answerNamePublic`. */
export const nameNotice = (purpose: NamePurpose) => publishedNotice(purpose, NAME_NOTICES[purpose]);

/**
 * A person turns their public name on or off. Asking for what it already is records nothing. Two answers at
 * once take turns on the person's row, and the later one gets the later time, so a "no" that was saved while a
 * "yes" was still being written is the one that counts.
 */
export async function setNamePublic(
  userId: string,
  purpose: NamePurpose,
  show: boolean,
): Promise<void> {
  const notice = show ? await nameNotice(purpose) : null;
  await db.$transaction((tx) => answerNamePublic(tx, userId, purpose, notice));
}

/** `setNamePublic` in the caller's transaction: a yes to this notice, or a no. */
export async function answerNamePublic(
  tx: Prisma.TransactionClient,
  userId: string,
  purpose: NamePurpose,
  notice: { id: string } | null,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId}::uuid FOR NO KEY UPDATE`;
  const answers = await answersOf(tx, { userId, purpose });
  if (isConsentGranted(answers) === (notice !== null)) return;
  const latest = answers[0];
  await recordConsent(tx, {
    userId,
    purpose,
    // A "no" follows a "yes", so there is an answer whose notice it withdraws.
    noticeVersionId: notice?.id ?? latest!.noticeVersionId,
    decision: notice ? "GRANTED" : "WITHDRAWN",
    recordedAt: new Date(Math.max(Date.now(), latest ? latest.recordedAt.getTime() + 1 : 0)),
  });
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
export async function confirmAdulthood(
  userId: string,
  now = new Date(),
  client: Client = db,
): Promise<boolean> {
  const { count } = await client.user.updateMany({
    where: { id: userId, adultConfirmedAt: null },
    data: { adultConfirmedAt: now },
  });
  return count === 1;
}

/** The published version with exactly this text, publishing it first if there is none. */
export async function publishedNotice(purpose: ConsentPurpose, body: string) {
  const find = () => db.noticeVersion.findFirst({ where: { purpose, language: "en", body } });
  const existing = await find();
  if (existing) return existing;
  try {
    return await publishNotice({ purpose, body });
  } catch (err) {
    // Someone else published at the same moment.
    const winner = isUniqueViolationOn(err, "purpose", "language", "version") && (await find());
    if (winner) return winner;
    throw err;
  }
}

/**
 * A person's yes to "18 or older?" together with their acceptance of the current terms and privacy
 * notice. All three commit together, so a confirmed account always has both records. Repeating it
 * records nothing and returns false.
 */
export async function recordAdultAcceptance(userId: string): Promise<boolean> {
  const [terms, privacy] = [
    await publishedNotice("TERMS_OF_USE", TERMS_NOTICE),
    await publishedNotice("PRIVACY_NOTICE", PRIVACY_NOTICE),
  ];
  return db.$transaction(async (tx) => {
    if (!(await confirmAdulthood(userId, new Date(), tx))) return false;
    for (const notice of [terms, privacy]) {
      await recordConsent(tx, {
        userId,
        purpose: notice.purpose,
        noticeVersionId: notice.id,
        decision: "GRANTED",
      });
    }
    return true;
  });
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
