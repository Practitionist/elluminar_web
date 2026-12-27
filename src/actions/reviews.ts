"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { rolesWith } from "@/lib/auth/permissions";
import { answerNamePublic, nameNotice } from "@/lib/consent";
import { lockBuyer } from "@/lib/commerce/reservations";
import { db } from "@/lib/db";
import { notify } from "@/lib/notices";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { refreshReviews } from "@/lib/reviews/public";
import {
  answerSchema,
  needsALook,
  REVIEW_REASONS,
  REVIEW_REMOVAL_REASONS,
  saveReviewSchema,
} from "@/lib/reviews/rules";
import {
  findReviewedProduct,
  hasPassed,
  REVIEWED_PRODUCT,
  reviewStanding,
  type ReviewedProduct,
  shownReviewWhere,
  standingText,
} from "@/lib/reviews/standing";
import {
  ActionError,
  adminActionClient,
  ownerActionClient,
  rateLimit,
  tenantActionClient,
} from "@/lib/safe-action";

type Tx = Prisma.TransactionClient;

const CHANGED = "This review has changed since you opened the page. Reload it.";
const NO_ITEM = "This course or project can't be reviewed.";
const TAKEN_DOWN = "review.taken_down";
const PUBLISHED = "review.published";
const NOTHING_TAKEN_DOWN = { takenDownReason: null, takenDownById: null, takenDownAt: null };
const NO_ANSWER = { answer: null, answeredById: null, answeredAt: null };

/** The consent to be named says yes exactly while one of the person's reviews shows their name. */
async function keepNameConsent(tx: Tx, userId: string, notice: { id: string } | null) {
  const named = await tx.productReview.findFirst({
    where: { userId, showName: true },
    select: { id: true },
  });
  // A review that shows the name already was saved with a yes that still stands.
  if (named && !notice) return;
  await answerNamePublic(tx, userId, "REVIEW_NAME_PUBLIC", named ? notice : null);
}

/**
 * Whether the last decision of staff about this review was to take it down. Its row stays when the writer deletes it, and
 * the audit log keeps the decision, so a deletion changes nothing here. Publishing it ends this.
 */
async function lastTakenDown(tx: Tx, reviewId: string) {
  const last = await tx.auditLog.findFirst({
    where: { entityType: "ProductReview", entityId: reviewId, action: { in: [TAKEN_DOWN, PUBLISHED] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { action: true },
  });
  return last?.action === TAKEN_DOWN;
}

/**
 * Writes the person's one review of an item, or changes it. The proof is looked up here, for this person and this item, and
 * the database holds the review to it. After a refund the writer can still change what they wrote.
 */
export const saveReview = ownerActionClient
  .use(rateLimit("review-save"))
  .inputSchema(saveReviewSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { productId, stars, body, saysPassed, nameWasShown } = parsedInput;
    const userId = ctx.session.user.id;
    const notice = parsedInput.showName ? await nameNotice("REVIEW_NAME_PUBLIC") : null;
    const { product, status, showName } = await db.$transaction(async (tx) => {
      // Two clicks take turns, so the second one changes the review of the first.
      await lockBuyer(tx, userId);
      const product = await findReviewedProduct(productId, tx);
      if (!product) throw new ActionError(NO_ITEM);
      const standing = await reviewStanding(tx, userId, product);
      const old = await tx.productReview.findUnique({
        where: { userId_productId: { userId, productId } },
      });
      // The person took the name away in another window since this form was opened.
      const showName = parsedInput.showName && !(nameWasShown && old?.showName === false);
      const isNew = !old || old.status === "DELETED";
      if (!standing.may && (isNew || standing.why === "insider")) {
        throw new ActionError(standingText(standing.why, product.type));
      }
      if (old?.status === "TAKEN_DOWN" && old.body === body) {
        throw new ActionError("Change what was wrong with your review first. The reason is above it.");
      }
      if (saysPassed && !(await hasPassed(tx, userId, productId))) {
        throw new ActionError("“Passed” can be shown only for a project that you passed.");
      }

      const now = new Date();
      const sameText = !isNew && old.body === body;
      // Staff read this very text already, or nobody had to.
      const stays = sameText && old.status === "PUBLISHED";
      const afterTakeDown = !stays && old !== null && (await lastTakenDown(tx, old.id));
      const status = !stays && (afterTakeDown || needsALook(body)) ? "HELD" : "PUBLISHED";
      const words = { stars, body, showName, saysPassed, status } as const;
      if (!old) {
        if (!standing.may) throw new ActionError(NO_ITEM);
        await tx.productReview.create({ data: { userId, productId, ...standing.proof, ...words } });
      } else {
        const changed = !isNew && (!sameText || old.stars !== stars);
        if (changed && old.body) {
          await tx.productReviewVersion.create({
            data: { reviewId: old.id, stars: old.stars, body: old.body, replacedAt: now },
          });
        }
        const { count } = await tx.productReview.updateMany({
          where: { id: old.id, userId, updatedAt: old.updatedAt },
          data: {
            ...words,
            ...(isNew && standing.may ? { ...standing.proof, editedAt: null, deletedAt: null } : {}),
            ...(changed ? { editedAt: now } : {}),
            // A review written anew has no answer yet.
            ...(old.status === "TAKEN_DOWN" ? { ...NOTHING_TAKEN_DOWN, ...NO_ANSWER } : {}),
          },
        });
        if (count !== 1) throw new ActionError(CHANGED);
      }
      await keepNameConsent(tx, userId, showName ? notice : null);
      if (status === "HELD" && old?.status !== "HELD") {
        await notifyStaff(tx, {
          category: "CONTENT",
          title: "A review waits to be read",
          body: `${
            afterTakeDown ? "You took an earlier text of it down." : "Its text may hold an insult or a way to reach somebody."
          } Publish it, or say which rule it breaks.`,
          actionUrl: "/admin/reviews",
        });
      }
      return { product, status, showName };
    });
    refreshReviews(product);
    revalidatePath("/learn/reviews");
    return { status, nameStaysAway: parsedInput.showName && !showName };
  });

/** The writer deletes their review. Its text is kept 90 days for complaints, where nobody sees it. Safe to repeat. */
export const deleteReview = ownerActionClient
  .inputSchema(z.object({ productId: z.uuid() }))
  .action(async ({ parsedInput: { productId }, ctx }) => {
    const userId = ctx.session.user.id;
    const product = await db.$transaction(async (tx) => {
      await lockBuyer(tx, userId);
      const review = await tx.productReview.findUnique({
        where: { userId_productId: { userId, productId } },
        select: { id: true, stars: true, body: true, updatedAt: true, product: { select: REVIEWED_PRODUCT } },
      });
      if (!review?.body) return review?.product ?? null;
      const now = new Date();
      await tx.productReviewVersion.create({
        data: { reviewId: review.id, stars: review.stars, body: review.body, replacedAt: now },
      });
      const { count } = await tx.productReview.updateMany({
        where: { id: review.id, userId, updatedAt: review.updatedAt },
        data: {
          status: "DELETED",
          body: null,
          deletedAt: now,
          showName: false,
          saysPassed: false,
          ...NOTHING_TAKEN_DOWN,
          ...NO_ANSWER,
        },
      });
      if (count !== 1) throw new ActionError(CHANGED);
      await tx.productReviewReport.updateMany({
        where: { reviewId: review.id, handledAt: null },
        data: { handledAt: now },
      });
      await keepNameConsent(tx, userId, null);
      return review.product;
    });
    if (product) refreshReviews(product);
    revalidatePath("/learn/reviews");
    return { ok: true };
  });

/** Anyone signed in asks staff to look at a review, or at the studio's answer to it. Once per person and review. */
export const reportReview = ownerActionClient
  .use(rateLimit("review-report"))
  .inputSchema(z.object({ reviewId: z.uuid(), reason: z.enum(REVIEW_REASONS) }))
  .action(async ({ parsedInput: { reviewId, reason }, ctx }) => {
    const reporterId = ctx.session.user.id;
    await db.$transaction(async (tx) => {
      const review = await tx.productReview.findFirst({
        where: { id: reviewId, status: "PUBLISHED", userId: { not: reporterId } },
        select: { product: { select: REVIEWED_PRODUCT } },
      });
      // One that nobody can see is not there for them.
      const shown =
        review &&
        (await tx.productReview.count({ where: { id: reviewId, ...(await shownReviewWhere(review.product, tx)) } })) > 0;
      if (!shown) throw new ActionError("You can't report this review.");
      const { count } = await tx.productReviewReport.createMany({
        data: [{ reviewId, reporterId, reason }],
        skipDuplicates: true,
      });
      if (count === 0) return;
      await notifyStaff(tx, {
        category: "CONTENT",
        title: "A review was reported",
        body: REVIEW_REMOVAL_REASONS[reason],
        actionUrl: "/admin/reviews",
      });
    });
    return { ok: true };
  });

/** What staff decide about: the review as it was on their page. */
const seenReview = z.object({ reviewId: z.uuid(), seen: z.coerce.date() });

/** Changes a review that is still as staff saw it, closes its reports and writes the audit row. */
async function decide(
  staffId: string,
  { reviewId: id, seen }: z.infer<typeof seenReview>,
  from: Array<"PUBLISHED" | "HELD" | "TAKEN_DOWN">,
  data: Prisma.ProductReviewUncheckedUpdateManyInput,
  audit: { action: string; changes?: Array<{ field: string; before?: string; after?: string }> },
  then: (tx: Tx, review: { userId: string; product: ReviewedProduct }) => Promise<unknown>,
) {
  const product = await db.$transaction(async (tx) => {
    const before = await tx.productReview.findUnique({
      where: { id },
      select: { userId: true, product: { select: REVIEWED_PRODUCT } },
    });
    const { count } = await tx.productReview.updateMany({
      where: { id, updatedAt: seen, status: { in: from } },
      data,
    });
    if (!before || count !== 1) throw new ActionError(CHANGED);
    await tx.productReviewReport.updateMany({
      where: { reviewId: id, handledAt: null },
      data: { handledAt: new Date(), handledById: staffId },
    });
    await writeAudit(tx, {
      actorId: staffId,
      actorKind: "ADMIN",
      organizationId: before.product.organizationId,
      entityType: "ProductReview",
      entityId: id,
      ...audit,
    });
    await then(tx, before);
    return before.product;
  });
  refreshReviews(product);
  revalidatePath("/admin/reviews");
}

const tellWriter = (
  tx: Tx,
  { userId, product }: { userId: string; product: ReviewedProduct },
  title: string,
  body: string,
) =>
  notify(tx, {
    userId,
    kind: "case",
    category: "CONTENT",
    title: `${title}: ${product.title}`,
    body,
    actionUrl: `/learn/reviews/${product.id}`,
  });

/** Staff take a review down, or refuse one that waits, for a reason from the list. Its writer is told which. */
export const takeDownReview = adminActionClient
  .inputSchema(seenReview.extend({ reason: z.enum(REVIEW_REASONS) }))
  .action(async ({ parsedInput: { reason, ...review }, ctx }) => {
    const staffId = ctx.session.user.id;
    await decide(
      staffId,
      review,
      ["PUBLISHED", "HELD"],
      { status: "TAKEN_DOWN", takenDownReason: reason, takenDownById: staffId, takenDownAt: new Date() },
      { action: TAKEN_DOWN, changes: [{ field: "reason", after: reason }] },
      (tx, row) =>
        tellWriter(
          tx,
          row,
          "We took your review down",
          `${REVIEW_REMOVAL_REASONS[reason]}. You can write a new one. If you don't agree, write to us on the complaints page (/complaints).`,
        ),
    );
    return { ok: true };
  });

/** Staff publish a review that waited, or put one back after its writer complained. */
export const publishReview = adminActionClient
  .inputSchema(seenReview)
  .action(async ({ parsedInput, ctx }) => {
    await decide(
      ctx.session.user.id,
      parsedInput,
      ["HELD", "TAKEN_DOWN"],
      { status: "PUBLISHED", ...NOTHING_TAKEN_DOWN },
      { action: PUBLISHED, changes: [{ field: "status", after: "PUBLISHED" }] },
      (tx, row) => tellWriter(tx, row, "Your review is online", "Our staff read it, and everyone can see it now."),
    );
    return { ok: true };
  });

/** Staff looked at a reported review and leave it as it is. */
export const keepReview = adminActionClient.inputSchema(seenReview).action(async ({ parsedInput, ctx }) => {
  await decide(
    ctx.session.user.id,
    parsedInput,
    ["PUBLISHED"],
    { status: "PUBLISHED" },
    { action: "review.kept" },
    async () => {},
  );
  return { ok: true };
});

/** Staff remove the studio's answer, for the same reasons. The studio is told, and can answer again. */
export const removeReviewAnswer = adminActionClient
  .inputSchema(seenReview.extend({ reason: z.enum(REVIEW_REASONS) }))
  .action(async ({ parsedInput: { reason, ...review }, ctx }) => {
    await decide(
      ctx.session.user.id,
      review,
      ["PUBLISHED"],
      NO_ANSWER,
      { action: "review.answer_removed", changes: [{ field: "reason", after: reason }] },
      async (tx, { product }) => {
        const team = await tx.membership.findMany({
          where: {
            organizationId: product.organizationId!,
            status: "ACTIVE",
            role: { in: rolesWith("reviews.answer") },
          },
          select: { userId: true },
        });
        await notify(tx, team.map(({ userId }) => ({
          userId,
          kind: "studio" as const,
          category: "CONTENT" as const,
          title: `We removed your answer to a review of ${product.title}`,
          body: `${REVIEW_REMOVAL_REASONS[reason]}. You can write a new one.`,
          actionUrl: `/studio/${product.organization!.slug}/reviews`,
        })));
      },
    );
    return { ok: true };
  });

/** The studio's one public answer to a review of its own item. It can't delete the review. */
export const answerReview = tenantActionClient("reviews.answer")
  .inputSchema(
    z.object({ tenantSlug: z.string(), reviewId: z.uuid(), seen: z.coerce.date(), answer: answerSchema }),
  )
  .action(async ({ parsedInput: { reviewId: id, seen, answer }, ctx }) => {
    if (needsALook(answer)) {
      throw new ActionError("Leave out insults, phone numbers and email addresses. Everyone can read your answer.");
    }
    const answeredById = ctx.session.user.id;
    const product = await db.$transaction(async (tx) => {
      const { count } = await tx.productReview.updateMany({
        where: {
          id,
          product: { organizationId: ctx.tenant.id },
          status: "PUBLISHED",
          answeredAt: null,
          updatedAt: seen,
        },
        data: { answer, answeredById, answeredAt: new Date() },
      });
      if (count !== 1) throw new ActionError("This review has changed, or it was answered. Reload the page.");
      const { product } = await tx.productReview.findUniqueOrThrow({
        where: { id },
        select: { product: { select: REVIEWED_PRODUCT } },
      });
      await writeAudit(tx, {
        actorId: answeredById,
        actorKind: ctx.membership ? "USER" : "ADMIN",
        organizationId: ctx.tenant.id,
        action: "review.answered",
        entityType: "ProductReview",
        entityId: id,
      });
      return product;
    });
    refreshReviews(product);
    revalidatePath(`/studio/${ctx.tenant.slug}/reviews`);
    return { ok: true };
  });
