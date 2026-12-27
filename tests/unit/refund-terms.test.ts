import { describe, expect, it } from "vitest";

import {
  COURSE_REFUND_TERMS,
  PROJECT_REFUND_TERMS,
  refundTermsFor,
  SEAT_REFUND_TERMS,
} from "@/lib/commerce/refund-terms";

describe("the refund rules on a receipt", () => {
  it("are those of what was bought, in the words of the cart page", () => {
    const [course, cohort, project] = ["COURSE", "COURSE", "PROJECT"].map((productType) => ({ productType }));
    expect(refundTermsFor([course!])).toEqual([COURSE_REFUND_TERMS]);
    expect(refundTermsFor([project!])).toEqual([PROJECT_REFUND_TERMS]);
    expect(refundTermsFor([cohort!, project!])).toEqual([COURSE_REFUND_TERMS, PROJECT_REFUND_TERMS]);
  });

  it("say for a seat in a cohort that the start ends it", () => {
    expect(refundTermsFor([{ productType: "COURSE", cohortId: "c" }])).toEqual([COURSE_REFUND_TERMS, SEAT_REFUND_TERMS]);
    expect(SEAT_REFUND_TERMS).toContain("at least 7 days");
  });

  it("do not tell a project's buyer that nothing comes back after the kickoff", () => {
    expect(PROJECT_REFUND_TERMS).toContain("half of what you paid");
  });
});
