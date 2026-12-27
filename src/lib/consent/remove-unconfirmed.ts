import "server-only";

import { db } from "@/lib/db";
import { isForeignKeyViolation } from "@/lib/prisma-error";

/**
 * Relations that do not hold an account back: sign-in data, notifications and choices about them, unsent email, chat
 * blocks, carts and what it waits for go with it, and a complaint stays without the link to it. Every other relation of `User` holds something that must be kept, and is counted below.
 * `tests/unit/remove-unconfirmed.test.ts` reads the schema and fails when one is in neither list.
 */
export const DISPOSABLE_RELATIONS = [
  "sessions",
  "accounts",
  "twoFactors",
  "notifications",
  "outboxEmails",
  "noticePreferences",
  "noticeSettings",
  "browserSubscriptions",
  "complaints",
  "carts",
  "chatBlocksMade",
  "chatBlocks",
  "productInterests",
];

export const KEPT_LISTS = {
  memberships: true,
  invitationsSent: true,
  invitationsAccepted: true,
  invitationsMoved: true,
  organizationsApproved: true,
  mediaUploaded: true,
  videosUploaded: true,
  recordingsChecked: true,
  callOutcomes: true,
  auditLogs: true,
  appealsDecided: true,
  dayCreditsGiven: true,
  contentDecisions: true,
  orgDecisions: true,
  contentChanges: true,
  contentChangesSeen: true,
  consentRecords: true,
  featureFlagsUpdated: true,
  productsCreated: true,
  programsCreated: true,
  enrollments: true,
  accessGrantsMade: true,
  liveSessionsHosted: true,
  quizAttempts: true,
  assignmentSubmissions: true,
  submissionsGraded: true,
  projectRuns: true,
  mentorsVetted: true,
  mentorAssignmentsMade: true,
  projectReviews: true,
  orders: true,
  couponsCreated: true,
  couponRedemptions: true,
  subscriptions: true,
  refundsRequested: true,
  refundsDecided: true,
  externalRefunds: true,
  ledgerAccounts: true,
  ledgerTransactions: true,
  paymentsReversed: true,
  payoutsInitiated: true,
  payoutsApproved: true,
  disputesDecided: true,
  complaintsClosed: true,
  privacyRequests: true,
  privacyRequestsHandled: true,
  licenseSeats: true,
  poolRedemptions: true,
  programEnrollments: true,
  reportExportsRequested: true,
  credentials: true,
  portfolioAddresses: true,
  portfoliosHidden: true,
  discussionThreads: true,
  discussionPosts: true,
  chatMemberships: true,
  chatMessages: true,
  chatReports: true,
  chatReportsClosed: true,
  productReviews: true,
  productReviewsTakenDown: true,
  productReviewsAnswered: true,
  productReviewReports: true,
  productReviewsHandled: true,
} as const;

export const KEPT_SINGLES = ["mentorProfile", "portfolioProfile", "chatAccount"] as const;

/**
 * Deletes an account that never confirmed being 18 or older, if it owns nothing that must be kept.
 * False means it was kept: confirmed, staff, banned, or holding records. Nothing about the answer
 * is stored either way.
 */
export async function removeUnconfirmedAccount(userId: string): Promise<boolean> {
  const unconfirmed = { id: userId, adultConfirmedAt: null, role: "USER", banned: false } as const;
  try {
    return await db.$transaction(async (tx) => {
      // Holds back anything new that would point at the account while it is being checked: a
      // membership, unlike an order, would be deleted along with it.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findFirst({
        where: unconfirmed,
        select: {
          email: true,
          mentorProfile: { select: { id: true } },
          portfolioProfile: { select: { id: true } },
          chatAccount: { select: { userId: true } },
          _count: { select: KEPT_LISTS },
        },
      });
      if (!user) return false;
      if (KEPT_SINGLES.some((key) => user[key]) || Object.values(user._count).some((n) => n > 0)) {
        return false;
      }
      await tx.cart.deleteMany({ where: { userId } });
      await tx.verification.deleteMany({
        where: { OR: [{ identifier: { in: [user.email, `email-verification-otp-${user.email}`] } }, { value: userId }] },
      });
      // Sessions, linked accounts, two-factor secrets, notifications and outbox email go with the row (cascade).
      const { count } = await tx.user.deleteMany({ where: unconfirmed });
      if (count !== 1) throw new Error("account changed while it was being removed");
      return true;
    });
  } catch (err) {
    // Something the check above does not know of still refers to the account: keep it.
    if (isForeignKeyViolation(err)) return false;
    throw err;
  }
}
