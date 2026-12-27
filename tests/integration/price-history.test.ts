import { describe, expect, it } from "vitest";

import { previewCoupon } from "@/actions/cart";
import { setCoursePrice } from "@/actions/course";
import { getCourseCatalog } from "@/lib/catalog";
import { db } from "@/lib/db";

import { databaseMessage } from "./support/database-error";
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
  // The history is final, so only a superuser that skips the triggers can make it old.
  await db.$transaction([
    db.$executeRaw`SET LOCAL session_replication_role = replica`,
    db.pricePeriod.updateMany({
      where: { priceId: price.id },
      data: { startedAt: new Date(Date.now() - 60 * DAY) },
    }),
  ]);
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
  return { tenant, course, price, setPrice };
}

const shownPrice = async (courseId: string) => {
  const { slug } = await db.product.findUniqueOrThrow({ where: { id: courseId } });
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
      select: { amountMinor: true, onSale: true, reduced: true },
    });
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        { amountMinor: 100_000n, onSale: true, reduced: false },
        { amountMinor: 80_000n, onSale: true, reduced: true },
        { amountMinor: 80_000n, onSale: false, reduced: true },
      ]),
    );
  });

  it("keeps a price from being deleted once it has a history", async () => {
    const { price } = await onSaleSince60Days();
    await expect(db.price.delete({ where: { id: price.id } })).rejects.toThrow();
    expect(await db.pricePeriod.count({ where: { priceId: price.id } })).toBe(1);
  });

  it("is final: a row is never changed or removed, one by one or all at once", async () => {
    const { price } = await onSaleSince60Days();
    const history = () => db.pricePeriod.findMany({ where: { priceId: price.id } });
    const before = await history();
    const final = (err: unknown) => databaseMessage(err).includes("append-only");
    const where = { priceId: price.id };
    await expect(
      db.pricePeriod.updateMany({ where, data: { amountMinor: 1n } }),
    ).rejects.toSatisfy(final);
    await expect(db.pricePeriod.deleteMany({ where })).rejects.toSatisfy(final);
    await expect(db.$executeRaw`TRUNCATE "price_periods"`).rejects.toSatisfy(final);
    expect(await history()).toEqual(before);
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

  it("a draft typed at 5,000, changed to 800 and published shows no discount", async () => {
    const { tenant, owner } = await createTenant();
    const { course, price } = await createCourse(tenant.id, { priceMinor: 500_000n, status: "DRAFT" });
    actAs(owner);
    await setCoursePrice({
      tenantSlug: tenant.slug,
      courseId: course.id,
      amountRupees: 800,
      compareAtRupees: 5000,
    });
    await db.product.update({ where: { id: course.id }, data: { status: "PUBLISHED" } });
    expect((await shownPrice(course.id)).compareLabel).toBeUndefined();
    const rows = await db.pricePeriod.findMany({
      where: { priceId: price.id },
      orderBy: { startedAt: "asc" },
    });
    expect(rows.map((r) => [r.amountMinor, r.onSale])).toEqual([
      [500_000n, false],
      [80_000n, false],
      [80_000n, true],
    ]);
  });

  it("a price set while the course was unpublished never counts, and the one sold before does", async () => {
    const { course, setPrice } = await onSaleSince60Days();
    const publish = (status: "DRAFT" | "PUBLISHED") =>
      db.product.update({ where: { id: course.id }, data: { status } });
    await publish("DRAFT");
    await setPrice(5000, null);
    await setPrice(800, 5000);
    await publish("PUBLISHED");
    expect(await shownPrice(course.id)).toMatchObject({ compareLabel: "₹1,000" });
  });

  it("the time a studio is suspended is not on sale, for courses and cohorts", async () => {
    const { tenant, course, price } = await onSaleSince60Days();
    const cohort = await db.cohort.create({
      data: {
        organizationId: tenant.id,
        courseId: course.id,
        name: "January",
        slug: "january",
        startsAt: new Date(Date.now() + 30 * DAY),
        status: "OPEN",
        prices: { create: { productType: "COURSE", amountMinor: 200_000n } },
      },
      include: { prices: true },
    });
    const onSale = async (priceId: string) =>
      (await db.pricePeriod.findMany({ where: { priceId }, orderBy: { startedAt: "asc" } })).map(
        (p) => p.onSale,
      );
    const suspend = (status: "SUSPENDED" | "APPROVED") =>
      db.organization.update({ where: { id: tenant.id }, data: { status } });
    await suspend("SUSPENDED");
    await suspend("APPROVED");
    expect(await onSale(price.id)).toEqual([true, false, true]);
    await db.cohort.update({ where: { id: cohort.id }, data: { status: "RUNNING" } });
    expect(await onSale(cohort.prices[0]!.id)).toEqual([true, false, true, false]);
  });

  it("a publication and a new price at the same moment end with what is true", async () => {
    for (let i = 0; i < 5; i++) {
      const { tenant } = await createTenant();
      const { course, price } = await createCourse(tenant.id, { status: "DRAFT" });
      await Promise.all([
        db.product.update({ where: { id: course.id }, data: { status: "PUBLISHED" } }),
        db.price.update({ where: { id: price.id }, data: { amountMinor: 80_000n } }),
      ]);
      const last = await db.pricePeriod.findFirst({
        where: { priceId: price.id },
        orderBy: { startedAt: "desc" },
      });
      expect(last).toMatchObject({ amountMinor: 80_000n, onSale: true });
    }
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
    expect(preview?.data?.lowest).toMatchObject([{ title: course.title, amount: "₹900" }]);
  });
});
