import type { Prisma } from "@/generated/prisma/client";

/**
 * The project refund rule in the words a buyer reads. `projectRefund` decides it, and the refund policy page
 * has the full rules. A lawyer still has to check this wording and that page before live payments.
 */
export const PROJECT_REFUND_TERMS =
  "You can get a full refund of a project until it starts, at your kickoff. After that you get back half of what you paid, until your mentor gives the first review. Then nothing, unless we fail to deliver: if your mentor misses the kickoff, you can ask for a full refund until a new one is held, and if you lose your mentor and we don't find a new one within 7 days, you can ask for a full refund.";

export const COURSE_REFUND_TERMS = "Courses have a refund window, shown on the course page.";

/** What holds for a seat in a cohort beside the window. `courseRefundTerms` decides it. */
export const SEAT_REFUND_TERMS =
  "A seat in a cohort can be refunded in that window only until the cohort starts. If we move the start after you ordered, you have at least 7 days from then to ask.";

/** The refund rules of what an order holds, for its receipt. */
export const refundTermsFor = (items: Array<{ productType: string; cohortId?: string | null }>): string[] => [
  ...(items.some((i) => i.productType !== "PROJECT") ? [COURSE_REFUND_TERMS] : []),
  ...(items.some((i) => i.cohortId) ? [SEAT_REFUND_TERMS] : []),
  ...(items.some((i) => i.productType === "PROJECT") ? [PROJECT_REFUND_TERMS] : []),
];

/**
 * What a buyer reads who completed the course after we had asked for their refund. The words also mark that request as one
 * that was left to its buyer (`isLeftToBuyerRefund`).
 */
export const LEFT_TO_BUYER =
  "You finished the course before your refund was sent, so we did not send it. You keep the course, and the certificate if you got one. If you would rather have your money back, ask for a refund on your Orders page: you get back everything you paid, and your access and the certificate then end.";

/** A request of ours that was closed because its buyer completed the course. Nobody refused it. */
export const leftToBuyerWhere = {
  status: "REJECTED",
  reason: "COHORT_CANCELLED",
  decidedById: null,
  refusalReason: LEFT_TO_BUYER,
} satisfies Prisma.RefundWhereInput;
export const isLeftToBuyerRefund = (refund: { decidedById: string | null; refusalReason: string | null }) =>
  refund.decidedById === null && refund.refusalReason === LEFT_TO_BUYER;

/** Whether staff asked for a refund that its buyer had not asked for. The buyer reads the note as the reason. */
export const isStartedByStaff = (refund: { requestedById: string | null }, buyerId: string) =>
  refund.requestedById !== null && refund.requestedById !== buyerId;
