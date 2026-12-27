import { describe, expect, it } from "vitest";

import { courseRefundBlocker } from "@/lib/commerce/course-refund";
import { REFUND_RULE_VERSION, refundRuleOf } from "@/lib/commerce/refund-rule";

describe("the refund rule of a sale", () => {
  it("is the one it was sold under, also after a newer one", () => {
    const rules = { 1: "old", 2: "new" };
    expect(refundRuleOf(rules, 1)).toBe("old");
    expect(refundRuleOf(rules, 2)).toBe("new");
  });

  it("exists for every sale made today, and an unknown one is an error, never today's rule", () => {
    const sale = (refundRuleVersion: number) =>
      courseRefundBlocker(
        { refundRuleVersion, refundableUntil: new Date(1), enrollment: null },
        new Date(0),
      );
    for (let version = 1; version <= REFUND_RULE_VERSION; version++) expect(sale(version)).toBeNull();
    expect(() => sale(REFUND_RULE_VERSION + 1)).toThrow(/no refund rule/);
  });
});
