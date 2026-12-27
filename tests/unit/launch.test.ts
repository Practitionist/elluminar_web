import { beforeEach, describe, expect, it, vi } from "vitest";

import { COMPANY_FIELD_NAMES } from "@/lib/company-fields";
import { anythingOnSale, whatIsOnSale } from "@/lib/launch";

const state = vi.hoisted(() => ({ mode: "LIVE" as string, company: null as Record<string, string> | null }));

vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn }));
vi.mock("@/lib/catalog-visibility", () => ({ LISTED_WHERE: {} }));
vi.mock("@/lib/company", () => ({ getCompanyDetails: async () => state.company }));
vi.mock("@/lib/payments", () => ({ getPaymentProvider: () => ({ isConfigured: () => true, mode: () => state.mode }) }));
vi.mock("@/lib/db", () => ({
  db: {
    project: { findMany: async () => [{ tier: "MINI", defenseRequired: true }] },
    product: { findFirst: async () => ({ id: "c" }), findMany: async () => [{ slug: "LEARN" }] },
  },
}));

const filled = () => Object.fromEntries(COMPANY_FIELD_NAMES.map((f) => [f, "x"]));

describe("what is on sale", () => {
  beforeEach(() => Object.assign(state, { mode: "LIVE", company: filled() }));

  it("is read from what is listed, without projects that are still coming", async () => {
    const sale = await whatIsOnSale();
    expect(sale).toEqual({ courses: true, projects: false, plans: ["LEARN"] });
    expect(anythingOnSale(sale)).toBe(true);
  });

  it("is nothing on test payments or with a company detail missing", async () => {
    state.mode = "TEST";
    expect(anythingOnSale(await whatIsOnSale())).toBe(false);
    Object.assign(state, { mode: "LIVE", company: { ...filled(), [COMPANY_FIELD_NAMES[0]!]: "" } });
    expect(anythingOnSale(await whatIsOnSale())).toBe(false);
  });
});
