import type { CommerceItemType, ProductType } from "@/generated/prisma/enums";

/** What a line is called where a seat in a cohort differs from its course: in the cart, and in the scope of a coupon. */
export const itemTypeOf = (line: {
  productType: ProductType;
  cohortId?: string | null;
}): CommerceItemType => (line.cohortId ? "COHORT_SEAT" : line.productType);
