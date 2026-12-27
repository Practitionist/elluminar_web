import * as Sentry from "@sentry/nextjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { addToCart, previewCoupon } from "@/actions/cart";
import { createCheckout } from "@/actions/checkout";
import { requestRefund } from "@/actions/refunds";
import { COUPON_NOT_FOR_THIS_CART } from "@/lib/commerce/coupon-problem";
import { fulfillFreeOrder } from "@/lib/commerce/fulfillment";
import { REFUND_REVOKE_REASON } from "@/lib/credentials/revoke";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { runDailyMaintenance } from "@/lib/maintenance";

import { buy, startCheckout } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  enrol as enrolDirectly,
  fulfilmentFootprint,
  setCartToCourses,
  TEST_SETTINGS,
  type TestUser,
} from "./support/fixtures";
import { someoneWaits } from "./support/overlap";
import { actAs, runAs } from "./support/session";

/** Orders with nothing to pay, and the coupon box. Every amount here is invented. */

const DAY = 86_400_000;
const NOTHING_BUT_ACCESS = {
  payments: 0,
  invoices: 0,
  enrollments: 1,
  ledgerTransactions: 0,
  ledgerEntries: 0,
};

const providerCheckout = vi.spyOn(fakeProvider, "createCheckout");
beforeEach(() => {
  providerCheckout.mockClear();
});

async function freeCourse() {
  const { tenant } = await createTenant();
  return (await createCourse(tenant.id, { priceMinor: 0n })).course;
}

async function cohortOf(capacity: number, amountMinor: bigint) {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id);
  return db.cohort.create({
    data: {
      organizationId: tenant.id,
      courseId: course.id,
      name: "January",
      slug: "january",
      startsAt: new Date(Date.now() + 30 * DAY),
      status: "OPEN",
      capacity,
      prices: { create: { productType: "COURSE", currency: "INR", amountMinor } },
    },
  });
}

const coupon = (data: Partial<Parameters<typeof db.coupon.create>[0]["data"]> = {}) =>
  db.coupon.create({
    data: {
      code: "ALLOFF",
      name: "All off",
      discountType: "PERCENT",
      percentBps: 10_000,
      ...data,
    } as Parameters<typeof db.coupon.create>[0]["data"],
  });

describe("enrolling for free", () => {
  it("completes with no provider, payment, ledger entry or invoice, and takes only itself out of the cart", async () => {
    const course = await freeCourse();
    const { course: paid } = await createCourse((await createTenant()).tenant.id);
    const student = await createUser();
    await setCartToCourses(student.id, [paid.id, course.id]);
    // It works before payments are set up at all.
    const configured = vi.spyOn(fakeProvider, "isConfigured").mockReturnValue(false);

    actAs(student);
    const result = await createCheckout({ freeItem: { courseId: course.id } });
    configured.mockRestore();

    expect(result?.serverError).toBeUndefined();
    expect(result?.data?.status).toBe("enrolled");
    const orderId = result!.data!.orderId;
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: "PAID",
      totalMinor: 0n,
      userId: student.id,
    });
    expect(await fulfilmentFootprint(orderId)).toEqual(NOTHING_BUT_ACCESS);
    expect(await db.invoice.count()).toBe(0);
    expect(providerCheckout).not.toHaveBeenCalled();

    const cart = await db.cart.findFirstOrThrow({
      where: { userId: student.id, status: "ACTIVE" },
      include: { items: true },
    });
    expect(cart.items.map((i) => i.productId)).toEqual([paid.id]);
  });

  it("repeat clicks and two tabs enrol once, and each is told so", async () => {
    const course = await freeCourse();
    const student = await createUser();
    actAs(student);
    const click = () => createCheckout({ freeItem: { courseId: course.id } });
    const results = [...(await Promise.all([click(), click(), click()])), await click()];

    expect(new Set(results.map((r) => r?.data?.orderId)).size).toBe(1);
    expect(results.every((r) => r?.data?.status === "enrolled")).toBe(true);
    expect(await db.order.count()).toBe(1);
    expect(await db.enrollmentGrant.count()).toBe(1);
    expect(await db.notification.count({ where: { userId: student.id } })).toBe(1);
  });

  it("a failure after the enrolment is saved is reported, not shown as a failed enrolment", async () => {
    const course = await freeCourse();
    const student = await createUser();
    actAs(student);
    const failure = new Error("receipt step failed");
    // Thrown at once rather than as a rejected send, which the receipt step already handles.
    vi.mocked(sendEmail).mockImplementationOnce(() => {
      throw failure;
    });
    const result = await createCheckout({ freeItem: { courseId: course.id } });

    expect(result?.serverError).toBeUndefined();
    expect(result?.data?.status).toBe("enrolled");
    const { orderId } = result!.data!;
    expect(await fulfilmentFootprint(orderId)).toEqual(NOTHING_BUT_ACCESS);
    expect(Sentry.captureException).toHaveBeenCalledWith(
      failure,
      expect.objectContaining({ extra: { orderId } }),
    );
  });

  it("a certificate lost to a refund comes back from the daily job when enrolling again could not issue it", async () => {
    const course = await freeCourse();
    /** Finished the course, and has no access and no certificate since. */
    const finished = async (revokeReason: string) => {
      const student = await createUser();
      const { id: enrollmentId } = await enrolDirectly(student, course.id, {
        completedAt: new Date(),
        progressBps: 10_000,
        grant: null,
      });
      await db.credential.create({
        data: {
          userId: student.id,
          kind: "COURSE",
          courseId: course.id,
          enrollmentId,
          verificationCode: `CODE-${enrollmentId.slice(-8)}`,
          holderName: student.name,
          title: course.title,
          issuerName: "Studio",
          revokedAt: new Date(),
          revokeReason,
        },
      });
      return student;
    };
    const valid = (userId: string) => db.credential.count({ where: { userId, revokedAt: null } });
    const refunded = await finished(REFUND_REVOKE_REASON);
    const cheated = await finished("Copied from a classmate");

    // Without access there is nothing to give back.
    expect((await runDailyMaintenance()).results.courseCredentialsRestored).toBe(0);

    for (const student of [refunded, cheated]) {
      actAs(student);
      const again = await createCheckout({ freeItem: { courseId: course.id } });
      expect(again?.data?.status).toBe("enrolled");
    }
    // As if issuing had failed after the enrolment was saved.
    await db.credential.updateMany({
      where: { userId: refunded.id, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: REFUND_REVOKE_REASON },
    });

    const { results, failedSteps } = await runDailyMaintenance();
    expect(failedSteps).toEqual([]);
    expect(results).toMatchObject({ courseCredentialsRestored: 1, courseCredentialsFailing: 0 });
    expect(await valid(refunded.id)).toBe(1);
    expect(await valid(cheated.id)).toBe(0);
    expect((await runDailyMaintenance()).results.courseCredentialsRestored).toBe(0);
  });

  it("never completes anything that costs money, whatever the caller sends", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { priceMinor: 50_000n });
    const free = await freeCourse();
    const student = await createUser();
    actAs(student);

    const tampered = await createCheckout({
      freeItem: { courseId: course.id },
      totalMinor: 0,
      status: "PAID",
    } as Parameters<typeof createCheckout>[0]);
    expect(tampered?.serverError).toContain("isn't free");
    const twoIds = { courseId: free.id, cohortId: course.id };
    expect((await createCheckout({ freeItem: twoIds }))?.validationErrors).toBeDefined();
    expect(await db.order.count()).toBe(0);

    // Even called directly on a real unpaid order, or on someone else's free one.
    const { orderId } = await startCheckout(student, [course.id]);
    const complete = (userId: string, placedOrderId: string) =>
      fulfillFreeOrder(userId, async () => ({ placedOrderId }));
    await expect(complete(student.id, orderId)).rejects.toThrow(/without a payment/);
    const other = await createUser();
    const zero = await db.order.create({
      data: {
        userId: other.id,
        status: "PENDING_PAYMENT",
        billingName: other.name,
        billingEmail: other.email,
        items: {
          create: {
            productType: "COURSE",
            productId: free.id,
            sellerOrganizationId: free.organizationId,
            title: "Free",
            refundRuleVersion: 1,
            unitAmountMinor: 0n,
            totalMinor: 0n,
          },
        },
      },
    });
    await expect(complete(student.id, zero.id)).rejects.toThrow(/without a payment/);
    expect(await db.order.count({ where: { status: "PAID" } })).toBe(0);
    expect(await db.enrollmentGrant.count()).toBe(0);
  });

  it("follows the rules of buying: signed in, 18 or older, on sale, and self-paced", async () => {
    const course = await freeCourse();
    const enrol = (courseId = course.id) => createCheckout({ freeItem: { courseId } });
    const student = await createUser();

    actAs(null);
    expect((await enrol())?.serverError).toContain("signed in");
    actAs({ ...student, adultConfirmedAt: null });
    expect((await enrol())?.serverError).toContain("18 or older");

    actAs(student);
    const { tenant } = await createTenant({ status: "SUSPENDED" });
    const suspended = await createCourse(tenant.id, { priceMinor: 0n });
    expect((await enrol(suspended.course.id))?.serverError).toContain("isn't available");
    await db.product.update({ where: { id: course.id }, data: { status: "DRAFT" } });
    expect((await enrol())?.serverError).toContain("isn't available");

    // An author who teaches in cohorts only may have left the course's own price at zero.
    await db.product.update({
      where: { id: course.id },
      data: { status: "PUBLISHED", course: { update: { selfPacedEnabled: false } } },
    });
    expect((await enrol())?.serverError).toContain("cohorts only");
    expect((await addToCart({ itemType: "COURSE", courseId: course.id }))?.serverError).toContain(
      "cohorts only",
    );
    await setCartToCourses(student.id, [course.id]);
    expect((await createCheckout({}))?.serverError).toContain("cohorts only");
    expect(await db.order.count()).toBe(0);
  });

  it("two people after the last free seat: one gets it", async () => {
    const cohort = await cohortOf(1, 0n);
    const people = [await createUser(), await createUser()];
    const results = await Promise.all(
      people.map((p) => runAs(p, () => createCheckout({ freeItem: { cohortId: cohort.id } }))),
    );
    expect(results.filter((r) => r?.data?.status === "enrolled")).toHaveLength(1);
    expect(results.find((r) => r?.serverError)?.serverError).toContain("is full");
    expect(await db.order.count()).toBe(1);
    expect(await db.enrollment.count({ where: { cohortId: cohort.id } })).toBe(1);
  });

  it("offers no refund, alone or beside something paid for", async () => {
    const course = await freeCourse();
    const { course: paid } = await createCourse((await createTenant()).tenant.id);
    const student = await createUser();
    const { orderId } = await buy(student, [course.id, paid.id]);

    expect(await fulfilmentFootprint(orderId)).toMatchObject({
      payments: 1,
      invoices: 1,
      enrollments: 2,
      ledgerTransactions: 1,
    });
    const item = await db.orderItem.findFirstOrThrow({ where: { productId: course.id } });
    expect(item.refundableUntil).toBeNull();
    actAs(student);
    expect((await requestRefund({ orderItemId: item.id }))?.serverError).toContain(
      "Nothing was paid",
    );
    expect(await db.refund.count()).toBe(0);
  });
});

describe("a coupon that takes the cart to zero", () => {
  const checkoutWith = (couponCode = "alloff") =>
    createCheckout({ couponCode, billingStateCode: TEST_SETTINGS.sellerStateCode });

  it("completes once from two tabs, uses the coupon once and closes the cart", async () => {
    await coupon();
    const { course } = await createCourse((await createTenant()).tenant.id);
    const student = await createUser();
    await setCartToCourses(student.id, [course.id]);
    actAs(student);

    const results = await Promise.all([checkoutWith(), checkoutWith()]);
    const order = await db.order.findFirstOrThrow();
    // The slower tab gets the same order, or finds the cart already empty.
    for (const r of results) {
      if (r?.serverError) expect(r.serverError).toBe("Your cart is empty.");
      else expect(r?.data).toMatchObject({ status: "enrolled", orderId: order.id });
    }
    expect(results.some((r) => r?.data)).toBe(true);
    expect(await db.order.count()).toBe(1);
    expect(order).toMatchObject({ status: "PAID", totalMinor: 0n });
    expect(await fulfilmentFootprint(order.id)).toEqual(NOTHING_BUT_ACCESS);
    expect(await db.couponRedemption.count()).toBe(1);
    expect(await db.cart.count({ where: { convertedOrderId: order.id } })).toBe(1);
    expect(providerCheckout).not.toHaveBeenCalled();

    // Already enrolled.
    await setCartToCourses(student.id, [course.id]);
    expect((await createCheckout({}))?.serverError).toContain("already own");
  });

  it("a line added or removed while it completes is neither lost nor given", async () => {
    await coupon();
    const { tenant } = await createTenant();
    const [first, second] = [await createCourse(tenant.id), await createCourse(tenant.id)];
    const student = await createUser();
    actAs(student);
    const during = async (change: (cartId: string) => Promise<unknown>) => {
      const cart = await setCartToCourses(student.id, [first.course.id]);
      return db.$transaction(async (tx) => {
        // The checkout has priced the cart when it comes to wait for the buyer's row.
        await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${student.id}::uuid FOR NO KEY UPDATE`;
        const checkout = checkoutWith();
        await someoneWaits();
        await change(cart.id);
        return { checkout, cartId: cart.id };
      });
    };

    const added = await during(async () => {
      const result = await addToCart({ itemType: "COURSE", courseId: second.course.id });
      expect(result?.serverError).toBeUndefined();
    });
    expect((await added.checkout)?.serverError).toContain("cart has changed");
    expect(await db.cartItem.count({ where: { cartId: added.cartId } })).toBe(2);

    const removed = await during((cartId) => db.cartItem.deleteMany({ where: { cartId } }));
    expect((await removed.checkout)?.serverError).toContain("cart has changed");
    expect(await db.order.count()).toBe(0);
    expect(await db.enrollmentGrant.count()).toBe(0);
    expect(await db.couponRedemption.count()).toBe(0);
  });

  it("two people after the last use: one gets it", async () => {
    await coupon({ maxRedemptions: 1 });
    const { course } = await createCourse((await createTenant()).tenant.id);
    const people = [await createUser(), await createUser()];
    for (const p of people) await setCartToCourses(p.id, [course.id]);
    const results = await Promise.all(people.map((p) => runAs(p, () => checkoutWith())));
    expect(results.filter((r) => r?.data?.status === "enrolled")).toHaveLength(1);
    expect(results.find((r) => r?.serverError)?.serverError).toContain("reached its limit");
    expect(await db.couponRedemption.count()).toBe(1);
  });

  it("an abandoned order gives its use back when its hold ends", async () => {
    await coupon({ maxRedemptions: 1, percentBps: 5_000 });
    const { course } = await createCourse((await createTenant()).tenant.id);
    const [left, student] = [await createUser(), await createUser()];
    for (const p of [left, student]) await setCartToCourses(p.id, [course.id]);
    expect((await runAs(left, () => checkoutWith()))?.data?.status).toBe("payment");
    await db.coupon.updateMany({ data: { percentBps: 10_000 } });

    actAs(student);
    expect((await checkoutWith())?.serverError).toContain("reached its limit");
    await db.order.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await checkoutWith())?.data?.status).toBe("enrolled");
  });
});

describe("the coupon preview", () => {
  async function cartWith(priceMinor = 40_000n) {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { priceMinor });
    const student: TestUser = await createUser();
    await setCartToCourses(student.id, [course.id]);
    actAs(student);
    return { tenant, course, student };
  }
  const preview = (couponCode: string) => previewCoupon({ couponCode });

  it("shows what checkout then charges, and reserves nothing", async () => {
    await coupon({ percentBps: 2_500, maxRedemptions: 1 });
    await cartWith();
    for (let i = 0; i < 2; i++) {
      expect((await preview(" alloff "))?.data).toMatchObject({
        coupon: { code: "ALLOFF", totalBefore: "₹400", discount: "₹100" },
        total: "₹300",
        free: false,
      });
    }
    expect(await db.couponRedemption.count()).toBe(0);
    expect(await db.order.count()).toBe(0);
    const placed = await createCheckout({ couponCode: "ALLOFF" });
    expect(
      await db.order.findUniqueOrThrow({ where: { id: placed!.data!.orderId } }),
    ).toMatchObject({ totalMinor: 30_000n, discountMinor: 10_000n });
  });

  it("checkout checks again: a coupon that ended after the preview is refused", async () => {
    const { id } = await coupon();
    await cartWith();
    expect((await preview("ALLOFF"))?.data?.free).toBe(true);
    await db.coupon.update({ where: { id }, data: { endsAt: new Date(Date.now() - 1000) } });
    expect((await createCheckout({ couponCode: "ALLOFF" }))?.serverError).toContain("expired");
    expect(await db.order.count()).toBe(0);
  });

  it("answers every code that isn't for this cart with the same words", async () => {
    const other = await createTenant();
    const theirs = { organizationId: other.tenant.id };
    await coupon({ code: "THEIRS", ...theirs });
    await coupon({ code: "THEIRSOLD", ...theirs, endsAt: new Date(Date.now() - DAY) });
    await coupon({ code: "SWITCHEDOFF", active: false });
    await coupon({ code: "SOON", startsAt: new Date(Date.now() + DAY) });
    await coupon({
      code: "PROJECTS",
      scopeItems: { create: { kind: "ITEM_TYPE", itemType: "PROJECT" } },
    });
    await coupon({ code: "WORKS" });
    await cartWith();
    // `%` and `_` are wildcards to a pattern match; here they are only characters.
    const codes = ["NOPE", "%", "WORK_", "THEIRS", "THEIRSOLD", "SWITCHEDOFF", "SOON", "PROJECTS"];
    for (const code of codes) {
      expect((await preview(code))?.serverError, code).toBe(COUPON_NOT_FOR_THIS_CART);
      expect((await createCheckout({ couponCode: code }))?.serverError, code).toContain(
        COUPON_NOT_FOR_THIS_CART,
      );
    }
    expect((await preview("works"))?.data?.free).toBe(true);
  });

  it("refuses a coupon that would take a project below its lowest price", async () => {
    await coupon();
    const { tenant } = await createTenant();
    const student = await createUser();
    const { project } = await createProjectRun({
      organizationId: tenant.id,
      learnerId: (await createUser()).id,
    });
    await db.product.update({
      where: { id: project.id },
      data: {
        status: "PUBLISHED",
        visibility: "MARKETPLACE",
      },
    });
    await db.price.create({
      data: { productType: "PROJECT", productId: project.id, amountMinor: 10_000_000n },
    });
    await db.cart.create({
      data: {
        userId: student.id,
        items: { create: { productType: "PROJECT", productId: project.id } },
      },
    });
    actAs(student);
    expect((await preview("ALLOFF"))?.serverError).toContain("with that coupon");
    expect((await createCheckout({ couponCode: "ALLOFF" }))?.serverError).toContain(
      "with that coupon",
    );
    expect(await db.order.count()).toBe(0);
  });

  it("needs a signed-in student", async () => {
    await coupon();
    await cartWith();
    actAs(null);
    expect((await preview("ALLOFF"))?.serverError).toContain("signed in");
  });
});
