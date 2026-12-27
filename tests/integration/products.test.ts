import { describe, expect, it } from "vitest";

import { resolveItemPricing } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { newProduct } from "@/lib/new-product";
import { lockProduct } from "@/lib/product";

import { databaseMessage } from "./support/database-error";
import {
  boughtProject,
  createCohort,
  createCourse,
  createPlan,
  createTenant,
  createUser,
} from "./support/fixtures";

/** What the database promises about products and everything that points at one (ADR 0030). */

/** Each write is refused, for the reason given. */
async function expectRefused(writes: Array<[string, () => Promise<unknown>, RegExp]>) {
  for (const [what, write, why] of writes) {
    const err = await write().then(
      () => null,
      (e: unknown) => e,
    );
    expect(err, `${what} was accepted`).not.toBeNull();
    expect(databaseMessage(err), what).toMatch(why);
  }
}

describe("a product", () => {
  it("is always exactly one course, project or plan, of a seller that never changes", async () => {
    const { tenant } = await createTenant();
    const { tenant: other } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const base = { organizationId: tenant.id, title: "Alone", slug: "alone" };
    const projectRow = { tier: "SPRINT", durationWeeksMin: 1, durationWeeksMax: 2, mentorMinutesBudget: 1 } as const;
    await expectRefused([
      ["one without its own row", () => db.product.create({ data: newProduct({ ...base, type: "COURSE" }) }), /has no course/],
      ["one whose course is gone", () => db.course.delete({ where: { id: course.id } }), /has no course/],
      ["a course that is also a project", () => db.project.create({
        data: { id: course.id, organizationId: tenant.id, ...projectRow },
      }), /foreign key/i],
      ["a course of another studio than its product", () => db.course.update({
        where: { id: course.id },
        data: { organizationId: other.id },
      }), /foreign key/i],
      ["another seller", () => db.product.update({ where: { id: course.id }, data: { organizationId: other.id } }), /not allowed/],
      ["another type", () => db.product.update({ where: { id: course.id }, data: { type: "PROJECT" } }), /not allowed/],
      ["a course without a seller", () => db.product.create({
        data: newProduct({ ...base, organizationId: null, type: "COURSE" }),
      }), /products_seller_matches_type/],
      ["a project without a summary", () => db.product.create({
        data: newProduct({ ...base, type: "PROJECT", project: { create: projectRow } }),
      }), /products_project_has_summary/],
      ["the version of a project on a course", async () => {
        const { version } = await boughtProject();
        await db.product.update({ where: { id: course.id }, data: { publishedVersionId: version.id } });
      }, /foreign key/i],
    ]);
  });

  it("shares its address with nothing of its kind, plans included", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    await createPlan("SAME", "One");
    await expectRefused([
      ["a second plan with a code", () => createPlan("SAME", "Two"), /unique/i],
      ["a second course at an address", () => db.product.create({
        data: newProduct({ type: "COURSE", organizationId: tenant.id, title: "Two", slug: course.slug, course: { create: {} } }),
      }), /unique/i],
    ]);
    // A project may have it: its page is under /projects.
    const project = await db.product.create({
      data: newProduct({
        type: "PROJECT",
        organizationId: tenant.id,
        title: "Two",
        slug: course.slug,
        summary: "A project",
        project: {
          create: { tier: "SPRINT", durationWeeksMin: 1, durationWeeksMax: 2, mentorMinutesBudget: 1 },
        },
      }),
    });
    expect(project.slug).toBe(course.slug);
  });
});

describe("what points at a product", () => {
  it("a price is of one product and at most one of its cohorts, once while it is active", async () => {
    const { tenant } = await createTenant();
    const { course, price } = await createCourse(tenant.id);
    const { course: second } = await createCourse(tenant.id);
    const cohort = await createCohort(course);
    const of = { productType: "COURSE", productId: course.id, amountMinor: 1n } as const;
    await expectRefused([
      ["a second price of the course", () => db.price.create({ data: of }), /unique/i],
      ["a second price of the cohort", () => db.price.create({ data: { ...of, cohortId: cohort.id } }), /unique/i],
      ["a price of a course with a cohort of another", () => db.price.create({
        data: { ...of, productId: second.id, cohortId: cohort.id },
      }), /foreign key/i],
      ["a price under another type", () => db.price.create({ data: { ...of, productType: "PROJECT", active: false } }), /foreign key/i],
      ["a price that becomes the cohort's", () => db.price.update({ where: { id: price.id }, data: { cohortId: cohort.id } }), /not allowed/],
      ["a price that moves to another course", () => db.price.update({ where: { id: price.id }, data: { productId: second.id } }), /not allowed/],
    ]);
  });

  it("an order line has the seller, the price and the version of what it sells", async () => {
    const { item, project, version, tenant } = await boughtProject();
    const { course, price } = await createCourse(tenant.id);
    const { course: second, price: secondPrice } = await createCourse(tenant.id);
    const cohort = await createCohort(course);
    const seat = await db.price.findFirstOrThrow({ where: { cohortId: cohort.id } });
    const { tenant: other } = await createTenant();
    const sell = (data: object) => () =>
      db.orderItem.create({
        data: {
          orderId: item.orderId,
          productType: "COURSE",
          productId: course.id,
          sellerOrganizationId: tenant.id,
          title: "Sold",
          refundRuleVersion: 1,
          unitAmountMinor: 0n,
          totalMinor: 0n,
          ...data,
        },
      });
    await expectRefused([
      ["another seller", sell({ sellerOrganizationId: other.id }), /foreign key/i],
      ["no seller", sell({ sellerOrganizationId: null }), /order_items_seller_matches_type/],
      ["the price of another course", sell({ priceId: secondPrice.id }), /foreign key/i],
      ["the course at the price of a seat", sell({ priceId: seat.id }), /another cohort/],
      ["a seat at the price of the course", sell({ cohortId: cohort.id, priceId: price.id }), /another cohort/],
      ["a cohort of another course", sell({ productId: second.id, cohortId: cohort.id }), /foreign key/i],
      ["a course with a project's version", sell({ projectVersionId: version.id }), /order_items_version_matches_type/],
      ["a project without a version", sell({ productType: "PROJECT", productId: project.id }), /order_items_version_matches_type/],
      ["a project with a cohort", sell({
        productType: "PROJECT",
        productId: project.id,
        projectVersionId: version.id,
        cohortId: cohort.id,
      }), /order_items_cohort_only_on_course/],
    ]);
    await expect(sell({ priceId: price.id })()).resolves.toBeTruthy();
    await expect(sell({ cohortId: cohort.id, priceId: seat.id })()).resolves.toBeTruthy();
  });

  it("a programme and a credit pool take courses and projects, and a pool gives each once to a person", async () => {
    const { tenant: college } = await createTenant({ type: "COLLEGE" });
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const plan = await createPlan("PLUS", "Plus");
    const program = await db.program.create({
      data: { organizationId: college.id, title: "Programme", slug: "programme" },
    });
    const pool = await db.license.create({
      data: {
        organizationId: college.id,
        kind: "CREDIT_POOL",
        seats: 0,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 86_400_000),
      },
    });
    const redemption = {
      organizationId: college.id,
      licenseId: pool.id,
      userId: (await createUser()).id,
      productType: "COURSE",
      productId: course.id,
      amountMinor: 100n,
    } as const;
    await db.poolRedemption.create({ data: redemption });
    await expectRefused([
      ["the same course twice", () => db.poolRedemption.create({ data: redemption }), /unique/i],
      ["a plan from the pool", () => db.poolRedemption.create({
        data: { ...redemption, productType: "PLAN", productId: plan.id },
      }), /pool_redemptions_no_plan/],
      ["a plan in a programme", () => db.programItem.create({
        data: {
          organizationId: college.id,
          programId: program.id,
          position: 0,
          productType: "PLAN",
          productId: plan.id,
        },
      }), /program_items_no_plan/],
    ]);
  });

  it("a coupon for a course includes the seats of its cohorts, and names one thing per row", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const coupon = await db.coupon.create({
      data: { code: "ONE", name: "One", discountType: "PERCENT", percentBps: 1000 },
    });
    const scope = (data: object) => () =>
      db.couponScopeItem.create({ data: { couponId: coupon.id, kind: "PRODUCT", ...data } });
    await expectRefused([
      ["a product row without a product", scope({}), /coupon_scope_items_target_matches_kind/],
      ["a product and a studio", scope({ productId: course.id, organizationId: tenant.id }), /coupon_scope_items_target_matches_kind/],
      ["a studio row with a product", scope({ kind: "ORGANIZATION", productId: course.id }), /coupon_scope_items_target_matches_kind/],
    ]);
    await scope({ productId: course.id })();
    const cohort = await createCohort(course, { priceMinor: 100_000n });
    const { course: other } = await createCourse(tenant.id, { priceMinor: 100_000n });
    const discount = async (item: Parameters<typeof resolveItemPricing>[0]) =>
      (await resolveItemPricing(item, { couponCode: "ONE" })).lines[0]!.couponDiscountMinor;
    expect(await discount({ cohortId: cohort.id })).toBe(10_000n);
    expect(await discount({ courseId: other.id })).toBe(0n);
  });
});

describe("the lock of a product", () => {
  it("is taken by its studio and by staff, and another studio neither gets it nor waits for it", async () => {
    const { tenant } = await createTenant();
    const { tenant: other } = await createTenant();
    const { course } = await createCourse(tenant.id);
    await db.$transaction(async (holder) => {
      expect(await lockProduct(holder, course.id, tenant.id)).toBe(true);
      // Answered at once although the row is held: a wait would end with the lock timeout.
      const asked = await db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
        return lockProduct(tx, course.id, other.id);
      });
      expect(asked).toBe(false);
    });
    expect(await db.$transaction((tx) => lockProduct(tx, course.id, null))).toBe(true);
  });
});

it("what is sold, priced or in a cart for a cohort is found by an index of its own", async () => {
  // Seats are counted while the cohort is locked, so a scan of all sales would hold up every other buyer.
  const indexes = await db.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_indexes
     WHERE schemaname = 'public' AND tablename IN ('prices', 'cart_items', 'order_items')
       AND indexdef LIKE '%(cohort_id)' ORDER BY tablename`;
  expect(indexes.map((i) => i.tablename)).toEqual(["cart_items", "order_items", "prices"]);
});
