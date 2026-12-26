import { describe, expect, it } from "vitest";

import type { MemberRole } from "@/generated/prisma/enums";
import { canGrade, hasOrgRole, isPlatformAdmin, ORG_ROLE_GRANTS } from "@/lib/auth/roles";

/**
 * Grading authority: an enterprise learner holds a plain MEMBER row in the
 * buying org and must never be able to grade a peer's work.
 */

describe("role permission matrix", () => {
  it("pins which roles each membership role may act as", () => {
    expect(ORG_ROLE_GRANTS).toEqual({
      OWNER: ["OWNER", "ADMIN", "INSTRUCTOR", "MEMBER"],
      ADMIN: ["ADMIN", "INSTRUCTOR", "MEMBER"],
      INSTRUCTOR: ["INSTRUCTOR", "MEMBER"],
      MEMBER: ["MEMBER"],
    });
  });

  const cases: Array<[MemberRole, readonly MemberRole[], boolean]> = [
    ["OWNER", ["INSTRUCTOR"], true],
    ["ADMIN", ["INSTRUCTOR"], true],
    ["ADMIN", ["OWNER"], false],
    ["INSTRUCTOR", ["OWNER", "ADMIN"], false],
    ["MEMBER", ["OWNER", "ADMIN", "INSTRUCTOR"], false],
  ];

  it.each(cases)("%s against %j → %s", (role, allowed, expected) => {
    expect(hasOrgRole(role, allowed)).toBe(expected);
  });

  it("denies a missing membership", () => {
    expect(hasOrgRole(null, ["MEMBER"])).toBe(false);
    expect(hasOrgRole(undefined, ["MEMBER"])).toBe(false);
  });
});

describe("canGrade", () => {
  const cases: Array<[MemberRole | null | undefined, boolean]> = [
    ["OWNER", true],
    ["ADMIN", true],
    ["INSTRUCTOR", true],
    // A seat-provisioned learner must never grade.
    ["MEMBER", false],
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
    expect(isPlatformAdmin("SUPPORT")).toBe(false);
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
