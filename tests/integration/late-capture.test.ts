import { describe, expect, it } from "vitest";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { decideRefund } from "@/actions/refunds";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";

import { deliverWebhook } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  boughtProject,
  createCohort,
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  type TestUser,
} from "./support/fixtures";
import { someoneWaits } from "./support/overlap";
import { actAs, runAs } from "./support/session";

/** A payment can arrive after its buyer paid another order for the same thing. It is sold once and paid once. */

type Line = Pick<Prisma.CartItemUncheckedCreateInput, "productType" | "productId" | "cohortId">;

async function putInCart(buyer: TestUser, lines: Line[]) {
  const mine = { userId: buyer.id, status: "ACTIVE" as const };
  const cart = (await db.cart.findFirst({ where: mine })) ?? (await db.cart.create({ data: mine }));
  await db.cartItem.deleteMany({ where: { cartId: cart.id } });
  for (const line of lines) await db.cartItem.create({ data: { cartId: cart.id, ...line } });
}

const checkout = (buyer: TestUser) => runAs(buyer, () => createCheckout({ billingStateCode: "29" }));

/** Goes to the payment window with these lines. */
async function order(buyer: TestUser, lines: Line[]) {
  await putInCart(buyer, lines);
  const placed = await checkout(buyer);
  expect(placed?.serverError).toBeUndefined();
  const { orderId } = placed!.data!;
  const { providerOrderRef } = await db.payment.findFirstOrThrow({ where: { orderId } });
  const ref = providerOrderRef!;
  let told = 0;
  return {
    orderId,
    confirm: () => runAs(buyer, () => confirmCheckout(fakeProvider.pay(ref))),
    /** The payment company reports it, as often as it is called. */
    capture: async () => {
      if (told === 0) fakeProvider.pay(ref);
      const res = await deliverWebhook(fakeProvider.orderPaidEvent(ref), `evt_${orderId}_${++told}`);
      expect(res.status).toBe(200);
    },
    status: async () => (await db.order.findUniqueOrThrow({ where: { id: orderId } })).status,
  };
}

const courseLine = (course: { id: string }): Line => ({ productType: "COURSE", productId: course.id });

async function shop() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const { course: other } = await createCourse(tenant.id);
  return { tenant, course, other, buyer: await createUser() };
}

async function projectOnSale(organizationId: string) {
  const { project } = await createProjectRun({ organizationId, learnerId: (await createUser()).id });
  await db.price.create({
    data: { productType: "PROJECT", productId: project.id, amountMinor: 118_000n },
  });
  return project;
}

describe("a payment that arrives after a second paid order", () => {
  it.each(["course", "cohort seat", "project"] as const)(
    "gives no second %s, and all of it goes back once",
    async (what) => {
      const { tenant, course, other, buyer } = await shop();
      const line: Line =
        what === "course"
          ? courseLine(course)
          : what === "cohort seat"
            ? { ...courseLine(course), cohortId: (await createCohort(course)).id }
            : { productType: "PROJECT", productId: (await projectOnSale(tenant.id)).id };
      const late = await order(buyer, [line]);
      // Another cart, so the open order is not handed back. A seat has one unpaid order at a time.
      await db.order.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      const second = await order(buyer, [line, courseLine(other)]);
      expect((await second.confirm())?.data?.status).toBe("confirmed");
      const had = async () => ({
        grants: await db.enrollmentGrant.count({ where: { enrollment: { userId: buyer.id } } }),
        runs: await db.projectRun.count({ where: { userId: buyer.id } }),
        sales: await db.ledgerTransaction.count({ where: { kind: "SALE" } }),
        invoices: await db.invoice.count(),
      });
      const before = await had();
      expect(before.sales).toBe(2);

      await late.capture();
      await late.capture();
      expect((await late.confirm())?.serverError).toContain("already had something in it");
      expect(await had()).toEqual(before);
      expect(await late.status()).toBe("EXPIRED");

      const [refund, ...more] = await db.refund.findMany({ include: { payment: true } });
      expect(more).toEqual([]);
      expect(refund).toMatchObject({ status: "REQUESTED", kind: "ORDER", orderItemId: null });
      expect(refund!.payment.orderId).toBe(late.orderId);
      expect(refund!.amountMinor).toBe(refund!.payment.amountMinor);
      const told = await db.notification.findMany({
        where: { userId: buyer.id, title: "We're returning a payment" },
      });
      expect(told).toHaveLength(1);
      expect(told[0]!.body).toContain("you already had");

      actAs(await createUser({ role: "ADMIN" }));
      const approved = await decideRefund({ refundId: refund!.id, decision: "APPROVED" });
      expect(approved?.data?.status).toBe("processed");
      expect(await had()).toEqual(before);
      expect(await second.status()).toBe("PAID");
    },
  );

  it("with something else in it goes back whole, and says that the rest can be bought again", async () => {
    const { course, other, buyer } = await shop();
    const late = await order(buyer, [courseLine(course), courseLine(other)]);
    await (await order(buyer, [courseLine(course)])).capture();
    await late.capture();
    expect(await db.enrollment.count({ where: { userId: buyer.id } })).toBe(1);
    const { body } = await db.notification.findFirstOrThrow({
      where: { userId: buyer.id, title: "We're returning a payment" },
    });
    expect(body).toContain("you can buy that again");
    const again = await order(buyer, [courseLine(other)]);
    await again.capture();
    expect(await again.status()).toBe("PAID");
  });

  it("is still honoured when the buyer does not have what is in it", async () => {
    const { course, other, buyer } = await shop();
    const late = await order(buyer, [courseLine(course)]);
    await (await order(buyer, [courseLine(other)])).capture();
    await db.order.updateMany({ where: { id: late.orderId }, data: { status: "EXPIRED" } });
    await late.capture();
    expect(await late.status()).toBe("PAID");
    expect(await db.enrollment.count({ where: { userId: buyer.id } })).toBe(2);
    expect(await db.refund.count()).toBe(0);
  });
});

describe("at the same moment", () => {
  it("two orders with the same course are paid: one is given, the other goes back", async () => {
    for (let round = 0; round < 3; round++) {
      const { course, other, buyer } = await shop();
      const orders = [
        await order(buyer, [courseLine(course)]),
        await order(buyer, [courseLine(other), courseLine(course)]),
      ];
      await Promise.all(orders.map((o) => o.capture()));
      expect((await Promise.all(orders.map((o) => o.status()))).sort()).toEqual(["EXPIRED", "PAID"]);
      expect(
        await db.enrollmentGrant.count({
          where: { enrollment: { userId: buyer.id, courseId: course.id } },
        }),
      ).toBe(1);
      expect(await db.refund.count()).toBe(round + 1);
    }
  });

  it("a checkout that waited for a payment sees what it gave", async () => {
    const { course, other, buyer } = await shop();
    const first = await order(buyer, [courseLine(course)]);
    await putInCart(buyer, [courseLine(course), courseLine(other)]);
    const { paying, clicking } = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${buyer.id}::uuid FOR NO KEY UPDATE`;
      const paying = first.capture();
      await someoneWaits();
      return { paying, clicking: checkout(buyer) };
    });
    await paying;
    // It was priced with the course still in the cart, or finds it gone because it is bought.
    const answer = await clicking;
    if (answer?.serverError) expect(answer.serverError).toContain("already own");
    expect(await db.orderItem.count({ where: { productId: course.id } })).toBe(1);
  });
});

describe("a project", () => {
  it("can be bought again once its run is over, and not before", async () => {
    const { learner, project, projectRun } = await boughtProject({ run: { status: "IN_PROGRESS" } });
    await db.price.create({
      data: { productType: "PROJECT", productId: project.id, amountMinor: 118_000n },
    });
    const line: Line = { productType: "PROJECT", productId: project.id };
    await putInCart(learner, [line]);
    expect((await checkout(learner))?.serverError).toContain("isn't finished yet");
    await db.projectRun.update({
      where: { id: projectRun.id },
      data: { status: "FAILED", completedAt: new Date(), finalScoreBps: 4000 },
    });
    const again = await order(learner, [line]);
    await again.capture();
    await again.capture();
    expect(await again.status()).toBe("PAID");
    expect(await db.projectRun.count({ where: { userId: learner.id } })).toBe(2);
    expect(await db.refund.count()).toBe(0);
  });
});
