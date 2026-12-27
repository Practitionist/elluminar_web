import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ProductReviewSource, ProjectRunSource } from "@/generated/prisma/enums";
import { rolesWith } from "@/lib/auth/permissions";
import { TAKEN_BACK_WHERE } from "@/lib/credentials/revoke";
import { db } from "@/lib/db";
import { currentVerdictWhere } from "@/lib/learning/verdict";
import { COURSE_REVIEW_FROM_BPS } from "@/lib/reviews/rules";

/**
 * Who may review a course or project, and whose review is shown (docs/decisions/0039-reviews-from-buyers.md).
 *
 * A review needs a proof: an enrollment, or a run of the project, of the same person and the same product. Access that
 * ended by itself still counts, because the person learned: a contract or membership that ended, a seat that was taken
 * back, a free course they left. What was paid back does not, and neither does access that our staff took away.
 */

type Client = Prisma.TransactionClient;

export const REVIEWED_PRODUCT = {
  id: true,
  type: true,
  title: true,
  slug: true,
  organizationId: true,
  createdById: true,
  organization: { select: { slug: true, displayName: true } },
} satisfies Prisma.ProductSelect;
export type ReviewedProduct = Prisma.ProductGetPayload<{ select: typeof REVIEWED_PRODUCT }>;

/** The course or project a review is about. A plan has none. */
export const findReviewedProduct = (productId: string, client: Client = db) =>
  client.product.findFirst({
    where: { id: productId, type: { in: ["COURSE", "PROJECT"] } },
    select: REVIEWED_PRODUCT,
  });

/** No purchase, or one that was not paid back. */
const notPaidBack = [
  { orderItemId: null },
  { orderItem: { fulfillmentStatus: { not: "REFUNDED" as const } } },
];

/**
 * A membership counts unless its only payments went back to the person through a lost dispute. The same reason ends the access
 * of a membership that simply ran out, so the payments are asked.
 */
const standingSubscription = {
  OR: [
    { payments: { none: { disputes: { some: { settledAt: { not: null } } } } } },
    { payments: { some: { status: "CAPTURED", disputes: { none: { settledAt: { not: null } } } } } },
  ],
} satisfies Prisma.SubscriptionWhereInput;

const countingGrantWhere = {
  AND: [
    { OR: [{ subscriptionId: null }, { subscription: standingSubscription }] },
    { OR: [{ revokedAt: null }, { revokeReason: { notIn: ["REFUNDED", "STAFF_REVOKED"] } }] },
    { OR: notPaidBack },
  ],
} satisfies Prisma.EnrollmentGrantWhereInput;

/** Enrollments that let their person review the course: far enough, and with access that counts. */
export const reviewableEnrollmentWhere = {
  progressBps: { gte: COURSE_REVIEW_FROM_BPS },
  grants: { some: countingGrantWhere },
} satisfies Prisma.EnrollmentWhereInput;

const countingRunWhere = {
  status: { notIn: ["WITHDRAWN", "REFUNDED"] },
  // A project refunded after its marking keeps its result, so the order line is asked.
  AND: [
    { OR: notPaidBack },
    { OR: [{ subscriptionCreditId: null }, { subscriptionCredit: { subscription: standingSubscription } }] },
  ],
} satisfies Prisma.ProjectRunWhereInput;

/** Runs that let their person review the project: the final marking was given, whatever it said. */
export const reviewableRunWhere = {
  ...countingRunWhere,
  projectReviews: { some: currentVerdictWhere("MENTOR_FINAL") },
} satisfies Prisma.ProjectRunWhereInput;

/**
 * People who have nothing to do with the item: not our staff, never on the team of its studio (which covers everyone who
 * taught or wrote it), not the one who created it, and never a mentor of it. It is asked when a review is written and
 * again whenever reviews are shown, so the review of someone who joins later disappears by itself.
 */
export async function outsiderWhere(
  product: Pick<ReviewedProduct, "id" | "organizationId">,
  client: Client = db,
) {
  return {
    id: { notIn: await formerTeam(client, product.organizationId) },
    role: "USER",
    memberships: {
      none: { organizationId: product.organizationId ?? undefined, role: { in: rolesWith("content.edit") } },
    },
    productsCreated: { none: { id: product.id } },
    OR: [
      { mentorProfile: null },
      { mentorProfile: { assignments: { none: { projectRun: { projectId: product.id } } } } },
    ],
  } satisfies Prisma.UserWhereInput;
}

/**
 * People whose membership says something else today: they were on the team and were made a student, also by a new invitation.
 * Only the audit log remembers the role before.
 */
async function formerTeam(client: Client, organizationId: string | null): Promise<string[]> {
  if (!organizationId) return [];
  const changes = await client.auditLog.findMany({
    where: {
      organizationId,
      entityType: "Membership",
      action: { in: ["member.role_changed", "member.removed"] },
      changes: { some: { field: "role", before: { in: rolesWith("content.edit") } } },
    },
    select: { entityId: true },
  });
  if (changes.length === 0) return [];
  const members = await client.membership.findMany({
    where: { id: { in: changes.map((c) => c.entityId) }, organizationId },
    select: { userId: true },
  });
  return members.map((m) => m.userId);
}

/** The reviews that everyone sees and that the average counts. */
export const shownReviewWhere = async (
  product: Pick<ReviewedProduct, "id" | "organizationId">,
  client: Client = db,
) =>
  ({
    productId: product.id,
    status: "PUBLISHED",
    user: await outsiderWhere(product, client),
  }) satisfies Prisma.ProductReviewWhereInput;

export type Proof = { source: ProductReviewSource } & (
  | { enrollmentId: string; projectRunId: null }
  | { enrollmentId: null; projectRunId: string }
);

const paidOr = (item: { totalMinor: bigint } | null): ProductReviewSource =>
  item && item.totalMinor > 0n ? "BOUGHT" : "FREE";
/** The first of these that applies is what the review says. */
const RANK: ProductReviewSource[] = ["BOUGHT", "MEMBERSHIP", "ORGANIZATION", "FREE"];

const RUN_SOURCE: Record<Exclude<ProjectRunSource, "PURCHASE">, ProductReviewSource> = {
  SUBSCRIPTION_CREDIT: "MEMBERSHIP",
  ORG_LICENSE: "ORGANIZATION",
  PROGRAM: "ORGANIZATION",
  ADMIN_GRANT: "FREE",
};

/** This person's proof for this product, or null. */
export async function findProof(
  client: Client,
  userId: string,
  product: Pick<ReviewedProduct, "id" | "type">,
): Promise<Proof | null> {
  const orderItem = { select: { totalMinor: true } } as const;
  const proofs: Proof[] =
    product.type === "COURSE"
      ? (
          await client.enrollment.findMany({
            where: { userId, courseId: product.id, ...reviewableEnrollmentWhere },
            orderBy: { createdAt: "asc" },
            select: { id: true, grants: { where: countingGrantWhere, select: { source: true, orderItem } } },
          })
        ).flatMap(({ id, grants }) =>
          grants.map((grant) => ({
            enrollmentId: id,
            projectRunId: null,
            source:
              grant.source === "PURCHASE"
                ? paidOr(grant.orderItem)
                : grant.source === "SUBSCRIPTION"
                  ? "MEMBERSHIP"
                  : grant.source === "ORG_LICENSE" || grant.source === "PROGRAM"
                    ? "ORGANIZATION"
                    : "FREE",
          })),
        )
      : (
          await client.projectRun.findMany({
            where: { userId, projectId: product.id, ...reviewableRunWhere },
            orderBy: { createdAt: "asc" },
            select: { id: true, source: true, orderItem },
          })
        ).map((run) => ({
          enrollmentId: null,
          projectRunId: run.id,
          source: run.source === "PURCHASE" ? paidOr(run.orderItem) : RUN_SOURCE[run.source],
        }));
  for (const source of RANK) {
    const proof = proofs.find((p) => p.source === source);
    if (proof) return proof;
  }
  return null;
}

/** Runs that let a review say "passed". Staff took the certificate of none of them back. */
export const passedRunWhere = {
  status: "PASSED",
  credentials: { none: TAKEN_BACK_WHERE },
} satisfies Prisma.ProjectRunWhereInput;

/** Whether this person passed this project, in any of their runs. */
export async function hasPassed(client: Client, userId: string, projectId: string): Promise<boolean> {
  return (await client.projectRun.count({ where: { userId, projectId, ...passedRunWhere } })) > 0;
}

export type Standing =
  /** May write one. */
  | { may: true; proof: Proof }
  /** Belongs to the item, has it and is not far enough, or has nothing that counts. */
  | { may: false; why: "insider" | "too-early" | "no-proof" };

export async function reviewStanding(
  client: Client,
  userId: string,
  product: ReviewedProduct,
): Promise<Standing> {
  const outsider = await client.user.count({ where: { AND: [{ id: userId }, await outsiderWhere(product, client)] } });
  if (outsider === 0) return { may: false, why: "insider" };
  const proof = await findProof(client, userId, product);
  if (proof) return { may: true, proof };
  const has =
    product.type === "COURSE"
      ? await client.enrollment.count({
          where: { userId, courseId: product.id, grants: { some: countingGrantWhere } },
        })
      : await client.projectRun.count({ where: { userId, projectId: product.id, ...countingRunWhere } });
  return { may: false, why: has > 0 ? "too-early" : "no-proof" };
}

const KIND = { COURSE: "course", PROJECT: "project" } as const;

/** Why somebody can't write a review, in words for them. */
export function standingText(why: "insider" | "too-early" | "no-proof", type: ReviewedProduct["type"]): string {
  const kind = type === "COURSE" ? KIND.COURSE : KIND.PROJECT;
  if (why === "insider") {
    return `You belong to the team behind this ${kind}, or you did, so you can't review it. The same goes for its mentors and for our staff.`;
  }
  if (why === "too-early") {
    return type === "COURSE"
      ? "You can write a review once you have finished a third of this course."
      : "You can write a review once your mentor has given the final marking of this project.";
  }
  return `Only people who took this ${kind} can review it. A purchase that was refunded doesn't count.`;
}
