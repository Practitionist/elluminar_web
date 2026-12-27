import { describe, expect, it } from "vitest";

import { canBeInContract, contractItemWhere } from "@/lib/enterprise/contract-items";

/** Until a studio is paid for its part of a contract (issue #127). */
describe("an item in a contract with a college", () => {
  const item = (organizationId: string, isPlatform = false) => ({
    organizationId,
    organization: { isPlatform },
  });

  it("is the platform's own or the college's, never an outside studio's", () => {
    expect(canBeInContract(item("platform", true), "college")).toBe(true);
    expect(canBeInContract(item("college"), "college")).toBe(true);
    expect(canBeInContract(item("studio"), "college")).toBe(false);
  });

  it("is looked up by the same rule, and without a college only the platform's", () => {
    const platform = { organization: { isPlatform: true } };
    expect(contractItemWhere("college")).toEqual({ OR: [{ organizationId: "college" }, platform] });
    expect(contractItemWhere(null)).toEqual({ OR: [platform] });
  });
});
