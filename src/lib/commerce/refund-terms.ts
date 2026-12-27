/**
 * The project refund rule in the words a buyer reads. `projectRefund` decides it, and the refund policy page
 * has the full rules. A lawyer still has to check this wording and that page before live payments.
 */
export const PROJECT_REFUND_TERMS =
  "You can get a full refund of a project until it starts, at your kickoff. After that you get back half of what you paid, until your mentor gives the first review. Then nothing, unless we fail to deliver: if your mentor misses the kickoff, you can ask for a full refund until a new one is held, and if you lose your mentor and we don't find a new one within 7 days, you can ask for a full refund.";

export const COURSE_REFUND_TERMS = "Courses have a refund window, shown on the course page.";

/** What holds for a seat in a cohort beside the window. `courseRefundTerms` decides it. */
export const SEAT_REFUND_TERMS =
  "A seat in a cohort can be refunded in that window only until the cohort starts.";

/** The refund rules of what an order holds, for its receipt. */
export const refundTermsFor = (items: Array<{ productType: string; cohortId?: string | null }>): string[] => [
  ...(items.some((i) => i.productType !== "PROJECT") ? [COURSE_REFUND_TERMS] : []),
  ...(items.some((i) => i.cohortId) ? [SEAT_REFUND_TERMS] : []),
  ...(items.some((i) => i.productType === "PROJECT") ? [PROJECT_REFUND_TERMS] : []),
];
