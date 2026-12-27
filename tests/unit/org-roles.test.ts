import { describe, expect, it } from "vitest";

import type { OrganizationRole } from "@/generated/prisma/enums";
import { canGrade } from "@/lib/auth/permissions";
import { isPlatformAdmin } from "@/lib/auth/roles";

/**
 * Grading authority: an enterprise learner holds an ORG_STUDENT row in the
 * buying org and must never be able to grade a peer's work.
 */

describe("canGrade", () => {
  const cases: Array<[OrganizationRole | null | undefined, boolean]> = [
    ["ORG_OWNER", true],
    ["ORG_ADMIN", true],
    ["ORG_INSTRUCTOR", true],
    // A seat-provisioned learner must never grade.
    ["ORG_STUDENT", false],
    [null, false],
    [undefined, false],
  ];

  it.each(cases)("membership %s → %s", (membershipRole, expected) => {
    expect(canGrade({ membershipRole, isPlatformAdmin: false })).toBe(expected);
  });

  it("lets platform staff grade without an org membership", () => {
    expect(canGrade({ membershipRole: null, isPlatformAdmin: true })).toBe(true);
  });
});

describe("isPlatformAdmin", () => {
  it("is true only for ADMIN", () => {
    expect(isPlatformAdmin("ADMIN")).toBe(true);
    expect(isPlatformAdmin("STAFF")).toBe(false);
    expect(isPlatformAdmin("USER")).toBe(false);
  });

  it("is false for a missing role", () => {
    expect(isPlatformAdmin(undefined)).toBe(false);
    expect(isPlatformAdmin(null)).toBe(false);
    expect(isPlatformAdmin("")).toBe(false);
  });

  it("does not match the old lower-case value or near-misses", () => {
    expect(isPlatformAdmin("admin")).toBe(false);
    expect(isPlatformAdmin("Admin")).toBe(false);
    expect(isPlatformAdmin("ADMINISTRATOR")).toBe(false);
  });
});
