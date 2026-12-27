import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { PrivacyBlocker } from "@/generated/prisma/enums";
import { endMembership } from "@/lib/auth/members";
import { forgetInChats } from "@/lib/chat/sync";
import { recordConsent } from "@/lib/consent";
import { isConsentGranted } from "@/lib/consent/current";
import { forgetBrowsers } from "@/lib/browser-messages/devices";
import { TAKEN_BACK_WHERE } from "@/lib/credentials/revoke";
import { db } from "@/lib/db";
import { revokeSeatCore } from "@/lib/enterprise/roster";
import { revokeCourseAccess } from "@/lib/learning/access-grants";
import { forgetChoices } from "@/lib/notices/choices";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { getPaymentProvider } from "@/lib/payments";
import { cancelRazorpaySubscription, fetchRazorpaySubscription } from "@/lib/payments/razorpay";
import { erasePortfolio } from "@/lib/portfolio/address";
import { findBlockers } from "@/lib/privacy/blockers";
import { mailBlocked, mailErased, OPEN_REQUESTS } from "@/lib/privacy/requests";
import { GONE, OUTCOME } from "@/lib/privacy/words";
import { refreshReviews } from "@/lib/reviews/public";
import { REVIEWED_PRODUCT, type ReviewedProduct } from "@/lib/reviews/standing";
import { removeFilesOf } from "@/lib/storage";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * The erasure of an account (ADR 0038). What happens to each table is decided in `personal-data.ts`; this carries it out.
 *
 * First our database, in one transaction: all of it or nothing. Then the suppliers, one by one. The request stays open until
 * all of them are done, and each step can be repeated, so the daily job simply tries again.
 */

type Tx = Prisma.TransactionClient;

const BATCH = 50;
/** Reserved for examples (RFC 2606), so no mail to it can ever arrive. The id keeps each one unique. */
export const erasedAddress = (userId: string) => `erased-${userId}@erased.invalid`;

/** The daily step: erasures whose waiting time is over, those that were held up, and those a supplier has not finished. */
export async function runErasures(now = new Date(), until: Until = Infinity) {
  const result = { accountsErased: 0, erasuresHeldUp: 0, erasuresUnfinished: 0 };
  const due = await db.privacyRequest.findMany({
    where: { kind: "ERASE", status: { in: [...OPEN_REQUESTS] }, startsAt: { lte: now } },
    orderBy: { dueAt: "asc" },
    take: BATCH,
    select: { id: true, erasedAt: true },
  });
  const failures = createRunReporter("privacy");
  for (const { id, erasedAt } of due) {
    if (timeIsUp(until)) break;
    try {
      const outcome = erasedAt ? null : await eraseInDatabase(id, now);
      if (outcome === "changed") continue;
      if (outcome && "blockers" in outcome) {
        result.erasuresHeldUp += 1;
        if (outcome.isNew) await mailBlocked(id, outcome.person, outcome.blockers);
        continue;
      }
      if (outcome) {
        result.accountsErased += 1;
        // After the commit: the average has changed, or a name is gone.
        outcome.reviewed.forEach(refreshReviews);
      }
      const { finished, errors } = await finishAtSuppliers(id, now);
      if (!finished) result.erasuresUnfinished += 1;
      for (const err of errors) failures.add("supplier-not-finished", err, { privacyRequestId: id });
      // The address exists only here now, so this is tried once.
      if (outcome) await mailErased(id, outcome.person, outcome.note);
    } catch (err) {
      failures.add("erasure-failed", err, { privacyRequestId: id });
    }
  }
  failures.flush();
  return result;
}

type Person = { name: string; email: string };
type Outcome = "changed" | { blockers: PrivacyBlocker[]; isNew: boolean; person: Person } | { person: Person; note: string; reviewed: ReviewedProduct[] };

const noteFor = (request: { removeCertificates: boolean }) =>
  request.removeCertificates ? OUTCOME.erasedWithCertificates : OUTCOME.erased;

/** "changed": it was stopped, or another run was first. */
export async function eraseInDatabase(requestId: string, now = new Date()): Promise<Outcome> {
  return db.$transaction(
    async (tx): Promise<Outcome> => {
      await tx.$queryRaw`SELECT "id" FROM "privacy_requests" WHERE "id" = ${requestId}::uuid FOR UPDATE`;
      const request = await tx.privacyRequest.findFirst({
        where: { id: requestId, kind: "ERASE", status: { in: [...OPEN_REQUESTS] }, erasedAt: null, startsAt: { lte: now } },
      });
      if (!request) return "changed";
      const { userId } = request;
      // Their organizations, as `lockOrganization` does, so that the last two owners can't both leave. Then the account:
      // whatever would point to it, such as an order, waits until this is over.
      await tx.$queryRaw`
        SELECT "id" FROM "organizations" WHERE "id" IN (SELECT "organization_id" FROM "memberships" WHERE "user_id" = ${userId}::uuid)
        ORDER BY "id" FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, name: true, email: true } });

      const blockers = await findBlockers(tx, userId, now);
      if (blockers.length > 0) {
        await tx.privacyRequest.update({ where: { id: requestId }, data: { status: "BLOCKED", blockedBy: blockers } });
        return { blockers, isNew: request.status !== "BLOCKED", person: user };
      }

      const addresses = await addressesOf(tx, user);
      const reviewed = await clearReviews(tx, userId, request.keepReviews);
      await endWhatTheyHold(tx, user, now);
      await clearAddresses(tx, user, addresses);
      await clearWork(tx, userId);
      await clearConversations(tx, userId, now);
      await clearRecords(tx, user, addresses, now);
      await clearCertificates(tx, userId, request.removeCertificates);
      await clearSignIn(tx, user);

      const { count: erased } = await tx.user.updateMany({
        where: { id: userId, erasedAt: null, role: "USER" },
        data: {
          name: GONE.name,
          email: erasedAddress(userId),
          emailVerified: false,
          image: null,
          phone: null,
          banReason: null,
          twoFactorEnabled: false,
          erasedAt: now,
        },
      });
      const { count: noted } = await tx.privacyRequest.updateMany({
        where: { id: requestId, status: request.status, erasedAt: null },
        data: { status: "OPEN", blockedBy: [], erasedAt: now },
      });
      if (erased !== 1 || noted !== 1) throw new Error("the account changed while it was being erased");
      // No request is behind this, so there is no address or browser to note.
      await tx.auditLog.create({
        data: {
          actorKind: "SYSTEM",
          action: "user.erased",
          entityType: "User",
          entityId: userId,
          changes: { create: [{ field: "removeCertificates", after: String(request.removeCertificates) }] },
        },
      });
      return { person: user, note: noteFor(request), reviewed };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}

/** Every address we knew the person by. One that belongs to another account by now is that person's. */
async function addressesOf(tx: Tx, user: { id: string; email: string }): Promise<string[]> {
  const [invitations, seats] = await Promise.all([
    tx.invitation.findMany({
      where: { OR: [{ movedToUserId: user.id }, { acceptedById: user.id }] },
      select: { email: true },
    }),
    tx.licenseSeat.findMany({ where: { userId: user.id, inviteEmail: { not: null } }, select: { inviteEmail: true } }),
  ]);
  const known = [...new Set([user.email, ...invitations.map((i) => i.email), ...seats.map((s) => s.inviteEmail!)])];
  const others = await tx.user.findMany({ where: { email: { in: known }, id: { not: user.id } }, select: { email: true } });
  const taken = new Set(others.map((o) => o.email));
  return known.filter((email) => !taken.has(email));
}

/** Memberships, seats, a paid membership and every yes that still counts. */
async function endWhatTheyHold(tx: Tx, user: { id: string; email: string }, now: Date) {
  const { id: userId } = user;
  const memberships = await tx.membership.findMany({
    where: { userId, status: { not: "REMOVED" } },
    select: { id: true, organizationId: true, userId: true, role: true, status: true },
  });
  for (const membership of memberships) {
    if (!(await endMembership(tx, { ...membership, user }))) throw new Error("a membership changed meanwhile");
  }
  const seats = await tx.licenseSeat.findMany({
    where: { userId, status: { in: ["INVITED", "ACTIVATED"] } },
    select: { id: true, organizationId: true },
  });
  for (const seat of seats) await revokeSeatCore(tx, seat.organizationId, seat.id);
  // A college keeps its record of who it paid for. A studio has no such reason.
  await tx.membership.updateMany({
    where: { userId, organization: { buyStatus: "NONE" } },
    data: { leftName: null, leftEmail: null },
  });
  await tx.courseInstructor.deleteMany({ where: { userId } });

  // `endMandates` finds them by this time and cancels them at the payment provider.
  const ended = await tx.subscription.updateManyAndReturn({
    where: { userId, status: { notIn: ["CANCELLED", "EXPIRED"] } },
    data: { status: "CANCELLED", cancelledAt: now, endedAt: now },
    select: { id: true },
  });
  for (const { id: subscriptionId } of ended) await revokeCourseAccess(tx, { subscriptionId }, "SUBSCRIPTION_ENDED");

  // Being recorded, being named, the portfolio, marketing email. Taking back a recording hides it until the studio has cut the person out.
  const answers = await tx.consentRecord.findMany({
    where: { userId, purpose: { in: ["SESSION_RECORDING", "MARKETING_EMAIL", "MENTOR_NAME_PUBLIC", "CONTENT_NAME_PUBLIC", "REVIEW_NAME_PUBLIC", "PORTFOLIO_PUBLIC"] } },
    orderBy: { recordedAt: "desc" },
  });
  for (const given of Map.groupBy(answers, (a) => `${a.purpose}:${a.liveSessionId}`).values()) {
    const [latest] = given;
    if (!latest || !isConsentGranted(given)) continue;
    await recordConsent(tx, {
      userId,
      purpose: latest.purpose,
      noticeVersionId: latest.noticeVersionId,
      decision: "WITHDRAWN",
      liveSessionId: latest.liveSessionId,
      recordedAt: new Date(Math.max(now.getTime(), latest.recordedAt.getTime() + 1)),
    });
  }
}

/** Invitations and seats, so that whoever has the address next gets nothing that was meant for this person. */
async function clearAddresses(tx: Tx, user: { id: string; email: string }, addresses: string[]) {
  const theirs = {
    OR: [{ email: { in: addresses } }, { acceptedById: user.id }, { movedToUserId: user.id }],
  } satisfies Prisma.InvitationWhereInput;
  await tx.outboxEmail.deleteMany({ where: { OR: [{ userId: user.id }, { invitation: theirs }] } });
  await tx.invitation.updateMany({ where: { ...theirs, status: "PENDING" }, data: { status: "CANCELLED" } });
  await tx.invitation.updateMany({ where: theirs, data: { email: erasedAddress(user.id) } });
  // "Notify me", with the account or by an address alone. The email that waits for it goes too (cascade).
  await tx.productInterest.deleteMany({ where: { OR: [{ userId: user.id }, { email: { in: addresses } }] } });
  // One that nobody ever took up has only the address.
  await tx.licenseSeat.deleteMany({ where: { userId: null, inviteEmail: { in: addresses } } });
  await tx.licenseSeat.updateMany({ where: { userId: user.id }, data: { inviteEmail: null } });

  const own = { memberships: { some: { userId: user.id } } };
  await tx.organization.updateMany({ where: { ...own, supportEmail: { in: addresses } }, data: { supportEmail: null } });
  await tx.organization.updateMany({ where: { ...own, billingEmail: { in: addresses } }, data: { billingEmail: null } });
}

/** Hand-ins, homework, answers and files. The marks stay. */
async function clearWork(tx: Tx, userId: string) {
  await tx.submissionFile.deleteMany({
    where: { OR: [{ assignmentSubmission: { userId } }, { stepSubmission: { projectRun: { userId } } }] },
  });
  const unused = {
    uploadedById: userId,
    lessonResources: { none: {} },
    submissionFiles: { none: {} },
    productThumbnails: { none: {} },
    reportExports: { none: {} },
  } satisfies Prisma.MediaAssetWhereInput;
  await tx.mediaAsset.deleteMany({ where: { ...unused, storage: "EXTERNAL_URL" } });
  // `removeFilesOf` deletes the stored files. One still being sent is left to the daily job: it could arrive after that.
  await tx.mediaAsset.updateMany({ where: { ...unused, status: { not: "UPLOADING" } }, data: { status: "DELETED" } });

  await tx.assignmentSubmission.updateMany({
    where: { userId },
    data: { text: null, repoUrl: null, url: null, feedback: null },
  });
  await tx.quizAnswer.updateMany({ where: { attempt: { userId } }, data: { textAnswer: null } });
  await tx.stepSubmission.updateMany({
    where: { projectRun: { userId } },
    data: { notes: null, repoUrl: null, artifactUrl: null },
  });
  await tx.projectRun.updateMany({ where: { userId }, data: { repoUrl: null } });
  await tx.verdictAppeal.updateMany({ where: { projectReview: { projectRun: { userId } } }, data: { reason: GONE.words } });
}

/**
 * Reviews go, with their earlier texts and the reports about them (cascade), or stay without a name. One that nobody can read
 * any more, taken down or deleted by its writer, goes either way. Returns the items whose pages show something else now.
 */
async function clearReviews(tx: Tx, userId: string, keep: boolean): Promise<ReviewedProduct[]> {
  const reviews = await tx.productReview.findMany({ where: { userId }, select: { product: { select: REVIEWED_PRODUCT } } });
  await tx.productReview.deleteMany({
    where: { userId, ...(keep ? { status: { in: ["TAKEN_DOWN", "DELETED"] } } : {}) },
  });
  await tx.productReviewVersion.deleteMany({ where: { review: { userId } } });
  await tx.productReview.updateMany({ where: { userId }, data: { showName: false, saysPassed: false } });
  return reviews.map((r) => r.product);
}

async function clearConversations(tx: Tx, userId: string, now: Date) {
  await tx.discussionThread.updateMany({ where: { authorId: userId }, data: { title: GONE.question, body: GONE.words } });
  await tx.discussionPost.updateMany({ where: { authorId: userId }, data: { body: GONE.words } });
  await tx.chatMessage.updateMany({ where: { authorId: userId }, data: { body: "", deletedAt: now } });
  await tx.chatReport.updateMany({ where: { reporterId: userId }, data: { details: null } });
  await tx.chatBlock.deleteMany({ where: { OR: [{ blockerId: userId }, { blockedId: userId }] } });
}

async function clearRecords(tx: Tx, user: { id: string }, addresses: string[], now: Date) {
  const { id: userId } = user;
  await tx.cart.deleteMany({ where: { userId } });
  await tx.notification.deleteMany({ where: { userId } });
  await forgetChoices(tx, userId);
  await forgetBrowsers(tx, userId);
  await tx.refund.updateMany({
    // What they wrote with their request, and the reason of a refund that staff started for them.
    where: { payment: { order: { userId } }, requestedById: { not: null }, note: { not: null } },
    data: { note: null },
  });
  // Also of a refund that we asked for ourselves, such as for a cancelled cohort.
  await tx.refund.updateMany({
    where: { payment: { order: { userId } }, refusalReason: { not: null } },
    data: { refusalReason: null },
  });
  await tx.complaint.updateMany({
    where: { OR: [{ userId }, { email: { in: addresses } }] },
    data: { name: GONE.name, email: erasedAddress(userId) },
  });
  await erasePortfolio(tx, userId, now);
  await tx.mentorProfile.updateMany({
    where: { userId },
    data: { headline: GONE.mentorHeadline, bio: null, expertiseTags: [], decisionReason: null, status: "EXITED" },
  });
  await tx.mentorAssignment.updateMany({ where: { mentorProfile: { userId } }, data: { kickoffUrl: null } });
  // The link of a class is the studio's.
  await tx.liveSession.updateMany({ where: { hostId: userId, mentorAssignmentId: { not: null } }, data: { joinUrl: null } });
}

async function clearCertificates(tx: Tx, userId: string, remove: boolean) {
  if (remove) await tx.credential.deleteMany({ where: { userId } });
  else {
    await tx.credential.updateMany({ where: { userId }, data: { holderName: GONE.certificateName } });
    // What staff wrote about the person. The certificate stays revoked, and says so.
    await tx.credential.updateMany({ where: { userId, ...TAKEN_BACK_WHERE }, data: { revokeReason: null } });
  }
}

/** Last, because it signs the person out everywhere. */
async function clearSignIn(tx: Tx, { id: userId, email }: { id: string; email: string }) {
  const sessions = await tx.session.findMany({ where: { userId }, select: { id: true } });
  const near = await tx.verification.findMany({
    where: { OR: [{ value: userId }, { identifier: { contains: userId } }, { identifier: { endsWith: email } }] },
    select: { id: true, identifier: true, value: true },
  });
  const theirs = near.filter(
    (v) =>
      v.value === userId ||
      v.identifier.includes(userId) ||
      v.identifier === email ||
      // better-auth's codes: "email-verification-otp-<address>". A longer address that ends the same is somebody else's.
      v.identifier.endsWith(`-otp-${email}`),
  );
  await tx.verification.deleteMany({
    where: {
      OR: [
        { id: { in: theirs.map((v) => v.id) } },
        { identifier: { in: sessions.map((s) => `two-factor-passed:${s.id}`) } },
      ],
    },
  });
  await tx.session.deleteMany({ where: { userId } });
  await tx.account.deleteMany({ where: { userId } });
  await tx.twoFactor.deleteMany({ where: { userId } });
}

/** The states of a mandate that takes no more money. */
const ENDED_MANDATES = ["cancelled", "completed", "expired"];

/** Memberships that the erasure ended. Asked first, because the provider refuses to cancel one twice. */
async function endMandates(userId: string, erasedAt: Date): Promise<boolean> {
  const mandates = await db.subscription.findMany({
    where: { userId, provider: "RAZORPAY", providerSubRef: { not: null }, endedAt: erasedAt },
    select: { providerSubRef: true, mode: true },
  });
  const mode = mandates.length > 0 ? getPaymentProvider().mode() : null;
  for (const mandate of mandates) {
    if (mandate.mode !== mode) throw new Error("a membership to cancel is in the other account of the payment provider");
    const { status } = await fetchRazorpaySubscription(mandate.providerSubRef!);
    if (!ENDED_MANDATES.includes(status)) await cancelRazorpaySubscription(mandate.providerSubRef!, false);
  }
  return true;
}

/**
 * The chat service, the payment provider and the file storage. The video host never had anything of a person, and the email
 * provider keeps no list of people. One that fails does not stop the others, and the next run asks all of them again.
 */
export async function finishAtSuppliers(
  requestId: string,
  now = new Date(),
): Promise<{ finished: boolean; errors: unknown[] }> {
  const request = await db.privacyRequest.findFirst({
    where: { id: requestId, kind: "ERASE", status: "OPEN", erasedAt: { not: null } },
  });
  if (!request) return { finished: false, errors: [] };
  const { userId, erasedAt } = request;
  const steps = await Promise.allSettled([
    forgetInChats(userId, now),
    endMandates(userId, erasedAt!),
    removeFilesOf(userId),
  ]);
  const errors = steps.flatMap((s) => (s.status === "rejected" ? [s.reason as unknown] : []));
  if (!steps.every((s) => s.status === "fulfilled" && s.value)) return { finished: false, errors };
  const { count } = await db.privacyRequest.updateMany({
    where: { id: requestId, status: "OPEN", erasedAt },
    data: { status: "DONE", completedAt: now, outcomeNote: noteFor(request) },
  });
  return { finished: count === 1, errors };
}
