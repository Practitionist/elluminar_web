import { describe, expect, it } from "vitest";

import {
  COURSE_REFUND_TERMS,
  PROJECT_REFUND_TERMS,
  refundTermsFor,
} from "@/lib/commerce/refund-terms";

describe("the refund rules on a receipt", () => {
  it("are those of what was bought, in the words of the cart page", () => {
    const [course, cohort, project] = ["COURSE", "COURSE", "PROJECT"].map((productType) => ({ productType }));
    expect(refundTermsFor([course!])).toEqual([COURSE_REFUND_TERMS]);
    expect(refundTermsFor([project!])).toEqual([PROJECT_REFUND_TERMS]);
    expect(refundTermsFor([cohort!, project!])).toEqual([COURSE_REFUND_TERMS, PROJECT_REFUND_TERMS]);
  });

  it("do not tell a project's buyer that nothing comes back after the kickoff", () => {
    expect(PROJECT_REFUND_TERMS).toContain("half of what you paid");
  });
});
