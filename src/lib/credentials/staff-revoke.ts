import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { tell } from "@/lib/auth/block-account";
import { type CertificateReason, certificateWords } from "@/lib/credentials/certificate-reasons";
import { earnedWithoutRefundedPurchase, REFUND_REVOKE_REASON, TAKEN_BACK_WHERE } from "@/lib/credentials/revoke";
import { db } from "@/lib/db";
import { rollupCourseCompletion, rollupProjectCompletion } from "@/lib/enterprise/program-progress";
import { asSentence } from "@/lib/learning/mentor-decisions";
import { notify } from "@/lib/notices";
import { refreshReviews } from "@/lib/reviews/public";
import { REVIEWED_PRODUCT } from "@/lib/reviews/standing";

/**
 * Staff take a certificate back for cheating, and give it back. The row stays, as with a refund, and `revokedAt` does the rest:
 * the public page shows "revoked" and the date and hides the scores, the portfolio leaves it out, nothing issues a new one.
 * More than with a refund, because the result itself is in doubt (`TAKEN_BACK_WHERE`): no review says "passed", and no
 * programme is completed by the work. The certificate of a programme is one of its own, and taken back by itself.
 */

const CREDENTIAL = {
  id: true, userId: true, title: true, enrollmentId: true, projectRunId: true, issuedAt: true,
  user: { select: { id: true, name: true, email: true } },
} satisfies Prisma.CredentialSelect;
type Taken = Prisma.CredentialGetPayload<{ select: typeof CREDENTIAL }>;

type Decision = { staffId: string; credentialId: string };

/** Never one of the staff member's own. An erased person can't be told, and has no name on it any more. */
const decidable = ({ staffId, credentialId }: Decision) =>
  ({ id: credentialId, userId: { not: staffId }, user: { erasedAt: null } }) satisfies Prisma.CredentialWhereInput;

const HOW_TO_OBJECT =
  "If you don't agree, write to us on the complaints page and tell us why. Somebody reads what you write and answers you, and we give the certificate back if we were wrong.";

const caseNotice = (credential: Taken, title: string, body: string) => ({
  userId: credential.userId,
  kind: "case" as const,
  category: "CREDENTIAL" as const,
  title,
  body,
  actionUrl: "/complaints",
});

/** Null when it is not a valid certificate of somebody else. */
export async function takeCertificateBack(input: Decision & { reason: CertificateReason; note: string }) {
  const now = new Date();
  const words = certificateWords(input.reason, asSentence(input.note));
  const taken = await db.$transaction(async (tx) => {
    const { count } = await tx.credential.updateMany({
      where: { ...decidable(input), revokedAt: null },
      data: { revokedAt: now, revokeReason: words },
    });
    if (count !== 1) return null;
    const credential = await tx.credential.findUniqueOrThrow({ where: { id: input.credentialId }, select: CREDENTIAL });
    await writeAudit(tx, {
      actorId: input.staffId,
      actorKind: "ADMIN",
      action: "credential.revoked",
      entityType: "Credential",
      entityId: credential.id,
      changes: [{ field: "reason", after: input.reason }],
    });
    await notify(
      tx,
      caseNotice(credential, "We took a certificate back", `“${credential.title}”. The reason: ${words} ${HOW_TO_OBJECT}`),
    );
    return credential;
  });
  if (!taken) return null;
  await afterChange(taken);
  return {
    mailed: await tell(taken.user, `certificate-revoked/${taken.id}/${now.getTime()}`, "We took a certificate back", [
      `We have taken back your certificate for “${taken.title}”.`,
      `The reason: ${words}`,
      "Anybody who checks its code now reads that it is revoked, and since when, but not why. It is no longer on your portfolio page. Your access to the course or project is not touched by this.",
      HOW_TO_OBJECT,
    ]),
  };
}

/** Null when staff had not taken it back. `refunded`: its purchase was refunded meanwhile, so it stays revoked, for that reason. */
export async function giveCertificateBack(input: Decision) {
  const now = new Date();
  const back = await db.$transaction(async (tx) => {
    const where = { ...decidable(input), ...TAKEN_BACK_WHERE };
    const credential = await tx.credential.findFirst({ where, select: CREDENTIAL });
    if (!credential) return null;
    const refunded = await lostToRefund(tx, credential, now);
    const { count } = await tx.credential.updateMany({
      where,
      data: refunded ? { revokeReason: REFUND_REVOKE_REASON } : { revokedAt: null, revokeReason: null },
    });
    if (count !== 1) return null;
    await writeAudit(tx, {
      actorId: input.staffId,
      actorKind: "ADMIN",
      action: "credential.restored",
      entityType: "Credential",
      entityId: credential.id,
      changes: [{ field: "valid", before: "false", after: String(!refunded) }],
    });
    await notify(tx, caseNotice(credential, backTitle(refunded), backText(credential, refunded)));
    return { credential, refunded };
  });
  if (!back) return null;
  const { credential, refunded } = back;
  await afterChange(credential);
  // A programme may have waited for this work alone.
  if (credential.enrollmentId) await rollupCourseCompletion(credential.enrollmentId);
  if (credential.projectRunId) await rollupProjectCompletion(credential.projectRunId);
  return {
    refunded,
    mailed: await tell(credential.user, `certificate-restored/${credential.id}/${now.getTime()}`, backTitle(refunded), [
      backText(credential, refunded),
      "If something is still not right, write to us on the complaints page.",
    ]),
  };
}

const backTitle = (refunded: boolean) =>
  refunded ? "We withdraw what we said about your certificate" : "Your certificate is valid again";
const backText = ({ title }: Taken, refunded: boolean) =>
  refunded
    ? `We looked again at your certificate for “${title}”, and no longer say that something was wrong with your work. It stays revoked for one reason only: the purchase was refunded meanwhile.`
    : `We looked again at your certificate for “${title}” and gave it back. Its link and its code are the same as before.`;

/** A refund looks only at certificates that are valid, so what it would have revoked meanwhile is found here. */
async function lostToRefund(tx: Prisma.TransactionClient, credential: Taken, now: Date): Promise<boolean> {
  const { enrollmentId } = credential;
  if (!enrollmentId) return false;
  // A refund that runs now holds these rows, and one that comes later waits and then finds the certificate valid.
  await tx.$queryRaw`SELECT "id" FROM "enrollment_grants" WHERE "enrollment_id" = ${enrollmentId}::uuid ORDER BY "id" FOR UPDATE`;
  const grants = await tx.enrollmentGrant.findMany({
    where: { enrollmentId },
    include: { orderItem: { select: { fulfillmentStatus: true } } },
  });
  const wasRefunded = (g: (typeof grants)[number]) =>
    g.revokeReason === "REFUNDED" || g.orderItem?.fulfillmentStatus === "REFUNDED";
  return (
    grants.some(wasRefunded) &&
    !earnedWithoutRefundedPurchase(grants.filter((g) => !wasRefunded(g)), credential.issuedAt, now)
  );
}

/** Pages of courses and projects where this person's review says "passed" are built anew. */
async function afterChange({ userId, projectRunId }: Taken) {
  if (!projectRunId) return;
  const reviews = await db.productReview.findMany({
    where: { userId, saysPassed: true, status: "PUBLISHED", product: { project: { runs: { some: { id: projectRunId } } } } },
    select: { product: { select: REVIEWED_PRODUCT } },
  });
  for (const { product } of reviews) refreshReviews(product);
}
