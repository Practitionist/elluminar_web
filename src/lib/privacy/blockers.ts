import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { PrivacyBlocker } from "@/generated/prisma/enums";
import { rolesWith } from "@/lib/auth/permissions";
import { HOLDING_DISPUTE_WHERE } from "@/lib/commerce/dispute-hold";
import { unpaidEntries } from "@/lib/commerce/payout-eligibility";
import { WAITING } from "@/lib/complaints/kinds";
import { ACTIVE_ASSIGNMENT_WHERE } from "@/lib/learning/mentor-assignments";
import { HOLDING_REFUND_WHERE, UNFINISHED_RUN_STATUSES } from "@/lib/learning/project-runs";

/** A captured payment can still arrive this long after its order expired (`reconcileUnpaidOrders`). */
const LATE_PAYMENT_MS = 24 * 3_600_000;

/** Whoever may manage the team: an owner. */
const OWNER = { role: { in: rolesWith("team.manage") }, status: "ACTIVE" } satisfies Prisma.MembershipWhereInput;

/** Organizations that would have no owner left. A closed one needs none. */
export const onlyOwnerWhere = (userId: string) =>
  ({
    status: { not: "CLOSED" },
    memberships: {
      some: { userId, ...OWNER },
      none: { userId: { not: userId }, ...OWNER },
    },
  }) satisfies Prisma.OrganizationWhereInput;

/**
 * What must end before this account can be erased, in the order of `PrivacyBlocker`. The page shows it, and the erasure asks
 * again under the lock of the account.
 */
export async function findBlockers(
  tx: Prisma.TransactionClient,
  userId: string,
  now = new Date(),
): Promise<PrivacyBlocker[]> {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { role: true, email: true, mentorProfile: { select: { ledgerAccounts: { select: { id: true } } } } },
  });
  /** Payments the person made, for an order or a membership. */
  const theirs = { OR: [{ order: { userId } }, { subscription: { userId } }] } satisfies Prisma.PaymentWhereInput;
  const accounts = user.mentorProfile?.ledgerAccounts.map((a) => a.id) ?? [];
  const fees = await unpaidEntries(tx, accounts, now);

  const found: Record<PrivacyBlocker, number | boolean> = {
    OPEN_PAYMENT: await tx.order.count({
      where: {
        userId,
        status: { in: ["PENDING_PAYMENT", "FAILED", "EXPIRED"] },
        OR: [{ expiresAt: { gt: new Date(now.getTime() - LATE_PAYMENT_MS) } }, { status: "PENDING_PAYMENT", expiresAt: null }],
      },
    }),
    OPEN_REFUND: await tx.refund.count({
      where: { AND: [HOLDING_REFUND_WHERE, { OR: [{ requestedById: userId }, { payment: theirs }] }] },
    }),
    OPEN_DISPUTE: await tx.paymentDispute.count({ where: { ...HOLDING_DISPUTE_WHERE, payment: theirs } }),
    OPEN_COMPLAINT:
      (await tx.complaint.count({
        where: { status: { in: [...WAITING] }, OR: [{ userId }, { email: user.email }] },
      })) +
      (await tx.chatReport.count({
        where: { closedAt: null, OR: [{ reporterId: userId }, { chat: { messages: { some: { authorId: userId } } } }] },
      })),
    RUNNING_PROJECT:
      (await tx.projectRun.count({ where: { userId, status: { in: UNFINISHED_RUN_STATUSES } } })) +
      (await tx.verdictAppeal.count({ where: { status: "OPEN", projectReview: { projectRun: { userId } } } })),
    MENTOR_WORK: await tx.mentorAssignment.count({ where: { ...ACTIVE_ASSIGNMENT_WHERE, mentorProfile: { userId } } }),
    // Also a minus: then the mentor owes us, and staff settle it first.
    MENTOR_FEES: [...fees.values()].some(
      (entries) => entries.reduce((sum, e) => sum + e.amountMinor, 0n) !== 0n || entries.some((e) => e.payoutId),
    ),
    ONLY_OWNER: await tx.organization.count({ where: onlyOwnerWhere(userId) }),
    STAFF_ACCOUNT: user.role !== "USER",
  };
  return Object.values(PrivacyBlocker).filter((blocker) => Boolean(found[blocker]));
}
