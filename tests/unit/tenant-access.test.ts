import { describe, expect, it } from "vitest";

import type { OrgType } from "@/generated/prisma/enums";
import {
  canAccessTenantType,
  tenantStatusDenial,
  ORG_TENANT_TYPES,
  STUDIO_TENANT_TYPES,
  tenantHomePath,
} from "@/lib/auth/tenant-access";

/**
 * Membership and role alone must not open a surface: a UNIVERSITY member must
 * never reach `/studio/<their-slug>`, even though the URL is typeable.
 */

const ALL_TYPES: readonly OrgType[] = ["CREATOR", "ENTERPRISE", "UNIVERSITY"];

describe("canAccessTenantType — creator studio (/studio/**)", () => {
  const cases: Array<[OrgType, boolean]> = [
    ["CREATOR", true],
    // The hole this closes: an org tenant must never reach the studio.
    ["UNIVERSITY", false],
    ["ENTERPRISE", false],
  ];

  it.each(cases)("%s → %s", (tenantType, expected) => {
    expect(
      canAccessTenantType({
        tenantType,
        allowedTypes: STUDIO_TENANT_TYPES,
        isPlatformAdmin: false,
      }),
    ).toBe(expected);
  });
});

describe("canAccessTenantType — org portal (/org/**)", () => {
  const cases: Array<[OrgType, boolean]> = [
    ["UNIVERSITY", true],
    ["ENTERPRISE", true],
    ["CREATOR", false],
  ];

  it.each(cases)("%s → %s", (tenantType, expected) => {
    expect(
      canAccessTenantType({
        tenantType,
        allowedTypes: ORG_TENANT_TYPES,
        isPlatformAdmin: false,
      }),
    ).toBe(expected);
  });
});

describe("canAccessTenantType — escape hatches", () => {
  it.each(ALL_TYPES)("platform admin opens the studio on a %s tenant", (tenantType) => {
    expect(
      canAccessTenantType({
        tenantType,
        allowedTypes: STUDIO_TENANT_TYPES,
        isPlatformAdmin: true,
      }),
    ).toBe(true);
  });

  it.each(ALL_TYPES)("platform admin opens the org portal on a %s tenant", (tenantType) => {
    expect(
      canAccessTenantType({
        tenantType,
        allowedTypes: ORG_TENANT_TYPES,
        isPlatformAdmin: true,
      }),
    ).toBe(true);
  });

  it.each(ALL_TYPES)("a deploy context never widens access for a %s tenant", (tenantType) => {
    // There is no preview override: the predicate takes no environment input.
    expect(
      canAccessTenantType({
        tenantType,
        allowedTypes: STUDIO_TENANT_TYPES,
        isPlatformAdmin: false,
      }),
    ).toBe(tenantType === "CREATOR");
  });
});

describe("canAccessTenantType — no constraint", () => {
  it.each(ALL_TYPES)("an omitted allowedTypes imposes nothing (%s)", (tenantType) => {
    expect(canAccessTenantType({ tenantType, isPlatformAdmin: false })).toBe(true);
  });

  it("treats an empty allowedTypes as no constraint, not as deny-all", () => {
    expect(
      canAccessTenantType({
        tenantType: "CREATOR",
        allowedTypes: [],
        isPlatformAdmin: false,
      }),
    ).toBe(true);
  });
});

describe("tenantHomePath", () => {
  const cases: Array<[OrgType, string]> = [
    ["CREATOR", "/studio/acme"],
    ["ENTERPRISE", "/org/acme"],
    ["UNIVERSITY", "/org/acme"],
  ];

  it.each(cases)("%s → %s", (tenantType, expected) => {
    expect(tenantHomePath("acme", tenantType)).toBe(expected);
  });

  it("sends a denied tenant to a surface that will actually accept it", () => {
    for (const tenantType of ALL_TYPES) {
      const home = tenantHomePath("acme", tenantType);
      if (home.startsWith("/studio/")) {
        expect(
          canAccessTenantType({
            tenantType,
            allowedTypes: STUDIO_TENANT_TYPES,
            isPlatformAdmin: false,
          }),
        ).toBe(true);
      } else if (home.startsWith("/org/")) {
        expect(
          canAccessTenantType({
            tenantType,
            allowedTypes: ORG_TENANT_TYPES,
            isPlatformAdmin: false,
          }),
        ).toBe(true);
      }
    }
  });
});

describe("surface type lists", () => {
  it("keeps the studio and the org portal disjoint", () => {
    for (const t of STUDIO_TENANT_TYPES) {
      expect(ORG_TENANT_TYPES).not.toContain(t);
    }
  });
});

describe("tenantStatusDenial", () => {
  it("blocks suspended and closed tenants from everything", () => {
    for (const status of ["SUSPENDED", "CLOSED"] as const) {
      expect(tenantStatusDenial({ status, isPlatformAdmin: false })).toBe("inactive");
      expect(tenantStatusDenial({ status, requireApproved: true, isPlatformAdmin: false })).toBe(
        "inactive",
      );
    }
  });

  it("lets applicants use their surface but not approval-gated capabilities", () => {
    for (const status of ["APPLIED", "IN_REVIEW"] as const) {
      expect(tenantStatusDenial({ status, isPlatformAdmin: false })).toBeNull();
      expect(tenantStatusDenial({ status, requireApproved: true, isPlatformAdmin: false })).toBe(
        "not-approved",
      );
    }
  });

  it("allows an approved tenant everything", () => {
    expect(tenantStatusDenial({ status: "APPROVED", isPlatformAdmin: false })).toBeNull();
    expect(
      tenantStatusDenial({ status: "APPROVED", requireApproved: true, isPlatformAdmin: false }),
    ).toBeNull();
  });

  it("never blocks platform admins, who must be able to open a suspended tenant", () => {
    expect(
      tenantStatusDenial({ status: "SUSPENDED", requireApproved: true, isPlatformAdmin: true }),
    ).toBeNull();
  });
});
