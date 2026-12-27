import { describe, expect, it } from "vitest";

import { previewCoupon } from "@/actions/cart";
import { setCoursePrice } from "@/actions/course";
import { getCourseCatalog } from "@/lib/catalog";
import { db } from "@/lib/db";

import {
  createCourse,
  createTenant,
  createUser,
  setCartToCourses,
} from "./support/fixtures";
import { actAs } from "./support/session";

const DAY = 86_400_000;

/** A course on sale at Rs 1,000 for 60 days, and its studio's owner signed in. */
async function onSaleSince60Days() {
  const { tenant, owner } = await createTenant();
  const { course, price } = await createCourse(tenant.id, { priceMinor: 100_000n });
  await db.pricePeriod.updateMany({
    where: { priceId: price.id },
    data: { startedAt: new Date(Date.now() - 60 * DAY) },
  });
  const setPrice = async (amountRupees: number, compareAtRupees: number | null) => {
    actAs(owner);
    const result = await setCoursePrice({
      tenantSlug: tenant.slug,
      courseId: course.id,
      amountRupees,
      compareAtRupees,
    });
    expect(result?.serverError).toBeUndefined();
  };
  return { course, price, setPrice };
}

const shownPrice = async (courseId: string) => {
  const { slug } = await db.course.findUniqueOrThrow({ where: { id: courseId } });
  return (await getCourseCatalog({})).find((e) => e.card.href.endsWith(`/${slug}`))!.card.price;
};

describe("price history", () => {
  it("has a row for each change, and none for saving the same price again", async () => {
    const { price, setPrice } = await onSaleSince60Days();
    await setPrice(800, 1000);
    await setPrice(800, 1000);
    await db.price.update({ where: { id: price.id }, data: { active: false } });
    const rows = await db.pricePeriod.findMany({
      where: { priceId: price.id },
      orderBy: { startedAt: "asc" },
      select: { amountMinor: true, active: true, reduced: true },
    });
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        { amountMinor: 100_000n, active: true, reduced: false },
        { amountMinor: 80_000n, active: true, reduced: true },
        { amountMinor: 80_000n, active: false, reduced: true },
      ]),
    );
  });

  it("the catalogue strikes through the lowest price before, not the one the seller typed", async () => {
    const { course, setPrice } = await onSaleSince60Days();
    await setPrice(800, 5000);
    expect(await shownPrice(course.id)).toMatchObject({ label: "₹800", compareLabel: "₹1,000" });
  });

  it("shows no discount for a course that never cost more", async () => {
    const { course, setPrice } = await onSaleSince60Days();
    await setPrice(1000, 5000);
    expect((await shownPrice(course.id)).compareLabel).toBeUndefined();
  });

  it("a coupon in the cart comes with the lowest price of the last 30 days", async () => {
    const { course, setPrice } = await onSaleSince60Days();
    await setPrice(900, null);
    await setPrice(1200, null);
    await db.coupon.create({
      data: { code: "SAVE10", name: "Ten", discountType: "PERCENT", percentBps: 1000 },
    });
    const buyer = await createUser();
    await setCartToCourses(buyer.id, [course.id]);
    actAs(buyer);
    const preview = await previewCoupon({ couponCode: "SAVE10" });
    expect(preview?.serverError).toBeUndefined();
    expect(preview?.data?.lowest).toEqual([{ title: course.title, amount: "₹900" }]);
  });
});
