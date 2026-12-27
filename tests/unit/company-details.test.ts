import { beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { platformSettings: { findUnique } } }));
vi.mock("next/cache", () => ({ unstable_cache: (read: () => unknown) => read }));

import { CompanyDetail, CompanyName } from "@/components/marketing/company-details";
import { getCompanyDetails, LIVE_PAYMENTS_REFUSED, livePaymentProblem } from "@/lib/company";
import {
  COMPANY_FIELD_NAMES,
  companyDetailsSchema,
  type CompanyDetails,
  darkPatternCheckIsCurrent,
  missingCompanyDetails,
} from "@/lib/company-fields";

import { renderPage, textOf } from "../support/render";

const full = Object.fromEntries(COMPANY_FIELD_NAMES.map((f) => [f, `x ${f}`])) as CompanyDetails;

beforeEach(() => {
  findUnique.mockReset().mockResolvedValue({ ...full, darkPatternCheckedAt: null });
});

describe("live payments", () => {
  it.each(COMPANY_FIELD_NAMES)("are refused while %s is missing", async (field) => {
    findUnique.mockResolvedValue({ ...full, [field]: null });
    await expect(livePaymentProblem("LIVE")).resolves.toBe(LIVE_PAYMENTS_REFUSED);
    findUnique.mockResolvedValue({ ...full, [field]: "  " });
    await expect(livePaymentProblem("LIVE")).resolves.toBe(LIVE_PAYMENTS_REFUSED);
  });

  it("are taken when everything is there, and refused without a settings row", async () => {
    await expect(livePaymentProblem("LIVE")).resolves.toBeNull();
    findUnique.mockResolvedValue(null);
    await expect(livePaymentProblem("LIVE")).resolves.toBe(LIVE_PAYMENTS_REFUSED);
    expect(missingCompanyDetails(null)).toHaveLength(COMPANY_FIELD_NAMES.length);
  });

  it("do not concern test payments", async () => {
    findUnique.mockResolvedValue(null);
    await expect(livePaymentProblem("TEST")).resolves.toBeNull();
  });
});

describe("the details on the site", () => {
  it("say so when one is not filled in, or when none can be read", async () => {
    findUnique.mockResolvedValue({ ...full, sellerLegalName: null, darkPatternCheckedAt: null });
    expect(textOf(await renderPage(CompanyName()))).toContain("not published yet");
    vi.spyOn(console, "error").mockImplementation(() => {});
    findUnique.mockRejectedValue(new Error("no database"));
    const details = await getCompanyDetails();
    expect(details).toBeNull();
    expect(textOf(await renderPage(CompanyDetail({ details, field: "grievanceEmail" })))).toBe(
      "not published yet",
    );
  });

  it("can be emptied and are checked when filled in", () => {
    const empty = Object.fromEntries(COMPANY_FIELD_NAMES.map((f) => [f, ""]));
    expect(companyDetailsSchema.safeParse(empty).success).toBe(true);
    expect(companyDetailsSchema.safeParse({ ...empty, sellerCin: "123" }).success).toBe(false);
    expect(companyDetailsSchema.safeParse({ ...empty, grievanceEmail: "nobody" }).success).toBe(false);
  });
});

describe("the yearly self-check", () => {
  const now = new Date("2027-06-01T00:00:00Z");
  it("is shown for a year", () => {
    expect(darkPatternCheckIsCurrent(null, now)).toBe(false);
    expect(darkPatternCheckIsCurrent(new Date("2027-01-01T00:00:00Z"), now)).toBe(true);
    expect(darkPatternCheckIsCurrent(new Date("2026-05-31T00:00:00Z"), now)).toBe(false);
  });
});
