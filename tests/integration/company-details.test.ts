import { afterEach, describe, expect, it, vi } from "vitest";

import { recordDarkPatternCheck, saveCompanyDetails } from "@/actions/company";
import { createCheckout } from "@/actions/checkout";
import { LIVE_PAYMENTS_REFUSED } from "@/lib/company";
import { db } from "@/lib/db";

import { startCheckout } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  createCourse,
  createTenant,
  createUser,
  setCartToCourses,
  TEST_SETTINGS,
} from "./support/fixtures";
import { actAs } from "./support/session";

const details = {
  sellerLegalName: TEST_SETTINGS.sellerLegalName,
  sellerAddress: TEST_SETTINGS.sellerAddress,
  sellerCin: "U00000XX0000XXX000000",
  sellerWebsite: TEST_SETTINGS.sellerWebsite,
  sellerEmail: TEST_SETTINGS.sellerEmail,
  sellerPhone: TEST_SETTINGS.sellerPhone,
  grievanceOfficerName: "Test Officer",
  grievanceOfficerTitle: "Head of support",
  grievanceEmail: "officer@supplier.test",
  grievancePhone: "+91 00000 00001",
  supportLandline: "+91 00 0000 0002",
  grievanceLandline: "+91 00 0000 0003",
};

afterEach(() => vi.restoreAllMocks());

async function cartWithCourse() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const learner = await createUser();
  await setCartToCourses(learner.id, [course.id]);
  return { learner, course };
}
const checkOut = () => createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });

describe("company details", () => {
  it("a live payment is refused until staff have filled them in, and no order is made", async () => {
    vi.spyOn(fakeProvider, "mode").mockReturnValue("LIVE" as never);
    const { learner } = await cartWithCourse();
    actAs(learner);
    expect((await checkOut())?.serverError).toBe(LIVE_PAYMENTS_REFUSED);
    expect(await db.order.count()).toBe(0);

    actAs(await createUser({ role: "admin" }));
    expect((await saveCompanyDetails(details))?.serverError).toBeUndefined();
    actAs(learner);
    expect((await checkOut())?.data?.status).toBe("payment");
  });

  it("a test payment works without them", async () => {
    const { learner, course } = await cartWithCourse();
    await expect(startCheckout(learner, [course.id])).resolves.toBeTruthy();
  });

  it("the audit row says which changed, not what they say", async () => {
    actAs(await createUser({ role: "admin" }));
    await saveCompanyDetails(details);
    await saveCompanyDetails(details);
    const rows = await db.auditLog.findMany({
      where: { action: "company.details.changed" },
      include: { changes: true },
    });
    expect(rows).toHaveLength(1);
    // The 24-hour hold is for the bank account only.
    expect((await db.platformSettings.findUniqueOrThrow({ where: { id: 1 } })).bankChangedAt).toBeNull();
    expect(rows[0]!.changes.map((c) => c.field).sort()).toEqual([
      "grievanceEmail",
      "grievanceLandline",
      "grievanceOfficerName",
      "grievanceOfficerTitle",
      "grievancePhone",
      "supportLandline",
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Test Officer|supplier\.test/);
  });

  it("only staff can change them or record the yearly check", async () => {
    actAs(await createUser());
    expect((await saveCompanyDetails(details))?.serverError).toBeTruthy();
    expect((await recordDarkPatternCheck({ confirmed: true }))?.serverError).toBeTruthy();
    expect(await db.platformSettings.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({
      grievanceEmail: null,
      darkPatternCheckedAt: null,
    });
  });
});
