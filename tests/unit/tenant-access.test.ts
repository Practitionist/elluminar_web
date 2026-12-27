import { describe, expect, it } from "vitest";

import type { OrgSideStatus, OrgStatus } from "@/generated/prisma/enums";
import {
  accountStatusFor,
  buyingStatus,
  canBuy,
  canSell,
  isBuyer,
  isSeller,
  sellingStatus,
  sidesFor,
  tenantDenial,
  tenantHomePath,
} from "@/lib/auth/tenant-access";

/**
 * Membership and role alone must not open a surface: a member of an organization that only buys must
 * never reach `/studio/<their-slug>`, even though the URL is typeable.
 */

const org = (
  sellStatus: OrgSideStatus,
  buyStatus: OrgSideStatus,
  status: OrgStatus = "APPROVED",
) => ({ status, sellStatus, buyStatus });

const SELLER = org("APPROVED", "NONE");
const BUYER = org("NONE", "APPROVED");
/** Refused by the database for now; the predicates are ready for it. */
const BOTH = org("APPROVED", "APPROVED");

describe("the state of a side", () => {
  it.each<[OrgStatus, OrgSideStatus, OrgSideStatus]>([
    ["APPROVED", "APPROVED", "APPROVED"],
    ["APPROVED", "PENDING", "PENDING"],
    ["APPROVED", "SUSPENDED", "SUSPENDED"],
    // The account holds its sides back, whatever they say.
    ["APPLIED", "APPROVED", "PENDING"],
    ["IN_REVIEW", "APPROVED", "PENDING"],
    ["SUSPENDED", "APPROVED", "SUSPENDED"],
    ["SUSPENDED", "PENDING", "SUSPENDED"],
    ["CLOSED", "APPROVED", "SUSPENDED"],
    ["APPROVED", "NONE", "NONE"],
    ["SUSPENDED", "NONE", "NONE"],
  ])("account %s, side %s → %s", (status, side, expected) => {
    expect(sellingStatus(org(side, "NONE", status))).toBe(expected);
    expect(buyingStatus(org("NONE", side, status))).toBe(expected);
    expect(canSell(org(side, "NONE", status))).toBe(expected === "APPROVED");
    expect(canBuy(org("NONE", side, status))).toBe(expected === "APPROVED");
  });

  it("one side says nothing about the other", () => {
    expect([canSell(SELLER), canBuy(SELLER)]).toEqual([true, false]);
    expect([canSell(BUYER), canBuy(BUYER)]).toEqual([false, true]);
    const sellingSuspended = org("SUSPENDED", "APPROVED");
    expect([canSell(sellingSuspended), canBuy(sellingSuspended)]).toEqual([false, true]);
    expect([isSeller(sellingSuspended), isBuyer(sellingSuspended)]).toEqual([true, true]);
  });
});

describe("tenantDenial", () => {
  const deny = (
    o: typeof SELLER,
    side?: "sell" | "buy",
    more: { requireApproved?: boolean; isPlatformAdmin?: boolean } = {},
  ) => tenantDenial({ org: o, side, isPlatformAdmin: false, ...more });

  it("keeps the studio for sellers and the org portal for buyers", () => {
    expect(deny(SELLER, "sell")).toBeNull();
    expect(deny(SELLER, "buy")).toBe("wrong-surface");
    expect(deny(BUYER, "buy")).toBeNull();
    // The hole this closes: a college must never reach the studio.
    expect(deny(BUYER, "sell")).toBe("wrong-surface");
    expect([deny(BOTH, "sell"), deny(BOTH, "buy")]).toEqual([null, null]);
  });

  it("names the wrong surface before the state, which is nobody's business there", () => {
    expect(deny(org("NONE", "SUSPENDED", "SUSPENDED"), "sell")).toBe("wrong-surface");
  });

  it("blocks a suspended side, and every side of a suspended or closed account", () => {
    const sellingSuspended = org("SUSPENDED", "APPROVED");
    expect(deny(sellingSuspended, "sell")).toBe("inactive");
    expect(deny(sellingSuspended, "buy")).toBeNull();
    for (const status of ["SUSPENDED", "CLOSED"] as const) {
      expect(deny({ ...BOTH, status }, "sell")).toBe("inactive");
      expect(deny({ ...BOTH, status }, "buy")).toBe("inactive");
      expect(deny({ ...BOTH, status })).toBe("inactive");
    }
  });

  it("lets applicants use their surface but not approval-gated capabilities", () => {
    for (const status of ["APPLIED", "IN_REVIEW"] as const) {
      const applicant = org("PENDING", "NONE", status);
      expect(deny(applicant, "sell")).toBeNull();
      expect(deny(applicant, "sell", { requireApproved: true })).toBe("not-approved");
      expect(deny(applicant, undefined, { requireApproved: true })).toBe("not-approved");
    }
    // Approved to buy, still waiting to sell.
    const waiting = org("PENDING", "APPROVED");
    expect(deny(waiting, "sell", { requireApproved: true })).toBe("not-approved");
    expect(deny(waiting, "buy", { requireApproved: true })).toBeNull();
    expect(deny(waiting, undefined, { requireApproved: true })).toBeNull();
  });

  it("never blocks platform admins, who must be able to open any tenant", () => {
    const admin = { requireApproved: true, isPlatformAdmin: true };
    expect(deny(BUYER, "sell", admin)).toBeNull();
    expect(deny(org("SUSPENDED", "NONE", "SUSPENDED"), "sell", admin)).toBeNull();
  });
});

describe("tenantHomePath", () => {
  it("sends a denied tenant to a surface that will actually accept it", () => {
    expect(tenantHomePath({ slug: "acme", ...SELLER })).toBe("/studio/acme");
    expect(tenantHomePath({ slug: "acme", ...BUYER })).toBe("/org/acme");
  });
});

describe("sidesFor", () => {
  it("a studio asks to sell, a college or company to buy", () => {
    expect(sidesFor("STUDIO", "PENDING")).toEqual({ sellStatus: "PENDING", buyStatus: "NONE" });
    for (const type of ["COLLEGE", "COMPANY"] as const) {
      expect(sidesFor(type, "APPROVED")).toEqual({ sellStatus: "NONE", buyStatus: "APPROVED" });
    }
  });
});

describe("accountStatusFor", () => {
  it.each<[OrgSideStatus, OrgSideStatus, OrgStatus]>([
    ["APPROVED", "NONE", "APPROVED"],
    ["NONE", "SUSPENDED", "SUSPENDED"],
    ["PENDING", "NONE", "APPLIED"],
    // Suspending one side leaves the other open.
    ["SUSPENDED", "APPROVED", "APPROVED"],
    ["SUSPENDED", "PENDING", "APPLIED"],
    ["SUSPENDED", "SUSPENDED", "SUSPENDED"],
  ])("selling %s, buying %s → %s", (sellStatus, buyStatus, expected) => {
    expect(accountStatusFor({ sellStatus, buyStatus })).toBe(expected);
  });
});
