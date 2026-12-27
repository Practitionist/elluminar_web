import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { takeOffline } from "@/actions/moderation";
import { requestRefund } from "@/actions/refunds";
import { db } from "@/lib/db";

import { buy, startCheckout } from "./support/checkout";
import { databaseMessage } from "./support/database-error";
import { fakeProvider } from "./support/fake-provider";
import { createCourse, createTenant, createUser, setCartToCourses } from "./support/fixtures";
import { someoneWaits } from "./support/overlap";
import { actAs, runAs } from "./support/session";

const today = vi.hoisted(() => ({ rule: 1 }));
vi.mock("@/lib/commerce/refund-rule", async (original) => ({
  ...(await original<typeof import("@/lib/commerce/refund-rule")>()),
  get REFUND_RULE_VERSION() {
    return today.rule;
  },
}));
afterEach(() => {
  today.rule = 1;
});

/** One order per click, and a sold line that stays as it was sold. */

async function cartWithCourse() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const buyer = await createUser();
  const cart = await setCartToCourses(buyer.id, [course.id]);
  actAs(buyer);
  return { tenant, course, buyer, cart };
}
const checkout = (requestKey?: string) => createCheckout({ requestKey, billingStateCode: "29" });

describe("one order per click", () => {
  it("the same key twice, also at the same moment, is one order with one payment to make", async () => {
    const { buyer } = await cartWithCourse();
    const key = randomUUID();
    const answers = await Promise.all([1, 2, 3].map(() => runAs(buyer, () => checkout(key))));
    answers.push(await checkout(key));
    expect(answers.map((a) => a?.serverError)).toEqual(Array(4).fill(undefined));
    expect(new Set(answers.map((a) => JSON.stringify(a!.data))).size).toBe(1);
    expect(await db.order.findMany()).toEqual([expect.objectContaining({ requestKey: key })]);
    expect(await db.payment.count()).toBe(1);
  });

  it("two tabs with the same cart share the order; another cart is another order", async () => {
    const { tenant, buyer, cart } = await cartWithCourse();
    const tabs = await Promise.all(
      [randomUUID(), randomUUID(), undefined].map((key) => runAs(buyer, () => checkout(key))),
    );
    expect(new Set(tabs.map((t) => t?.data?.orderId)).size).toBe(1);
    expect(await db.order.count()).toBe(1);

    const { course: second } = await createCourse(tenant.id);
    await db.cartItem.create({
      data: { cartId: cart.id, productType: "COURSE", productId: second.id },
    });
    expect((await checkout(randomUUID()))?.data?.orderId).not.toBe(tabs[0]?.data?.orderId);
    expect(await db.order.count()).toBe(2);
  });

  it("a key never makes a second order: not after it expired, was paid, or for another cart", async () => {
    const { tenant, cart, buyer, course } = await cartWithCourse();
    const key = randomUUID();
    const first = (await checkout(key))!.data!;
    const { course: second } = await createCourse(tenant.id);
    const added = await db.cartItem.create({
      data: { cartId: cart.id, productType: "COURSE", productId: second.id },
    });
    expect((await checkout(key))?.serverError).toContain("has ended");
    await db.cartItem.delete({ where: { id: added.id } });

    const { expiresAt } = await db.order.findFirstOrThrow();
    await db.order.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await checkout(key))?.serverError).toContain("has ended");
    await db.order.updateMany({ data: { expiresAt } });

    const payment = await db.payment.findFirstOrThrow({ where: { orderId: first.orderId } });
    const paid = await confirmCheckout(fakeProvider.pay(payment.providerOrderRef!));
    expect(paid?.data?.status).toBe("confirmed");
    expect((await checkout(key))?.serverError).toContain("already paid");
    expect(await db.order.count()).toBe(1);

    // Somebody else's key is their own.
    const other = await createUser();
    await setCartToCourses(other.id, [course.id]);
    expect((await runAs(other, () => checkout(key)))?.data?.orderId).not.toBe(first.orderId);
    expect(await db.order.count({ where: { userId: buyer.id } })).toBe(1);
  });

  it("an order with something taken off sale is not handed back, also when that happens during the click", async () => {
    const { buyer, course } = await cartWithCourse();
    const key = randomUUID();
    expect((await checkout(key))?.data?.status).toBe("payment");
    const staff = await createUser({ role: "ADMIN" });
    const during = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${buyer.id}::uuid FOR NO KEY UPDATE`;
      const answer = runAs(buyer, () => checkout(key));
      await someoneWaits();
      const down = await runAs(staff, () =>
        takeOffline({ itemType: "COURSE", itemId: course.id, reason: "Copied from a book." }),
      );
      expect(down?.serverError).toBeUndefined();
      return { answer };
    });
    expect((await during.answer)?.serverError).toContain("cart has changed");
    expect((await checkout(key))?.serverError).toContain("isn't for sale");
    expect((await checkout(randomUUID()))?.serverError).toContain("isn't for sale");
    expect(await db.order.count()).toBe(1);
  });

  it("an order whose first call to the payment company failed is finished by the next click", async () => {
    await cartWithCourse();
    vi.spyOn(fakeProvider, "createCheckout").mockRejectedValueOnce(new Error("ETIMEDOUT"));
    expect((await checkout(randomUUID()))?.serverError).toBeTruthy();
    const again = await checkout(randomUUID());
    expect(again?.serverError).toBeUndefined();
    const payment = await db.payment.findFirstOrThrow();
    expect(again?.data).toMatchObject({
      orderId: payment.orderId,
      checkout: { razorpayOrderId: payment.providerOrderRef },
    });
    expect(await db.order.count()).toBe(1);
  });
});

describe("a sold line", () => {
  it("is frozen once its order is paid, except for its delivery and refund window", async () => {
    const { buyer, course } = await cartWithCourse();
    const { orderId, providerOrderRef } = await startCheckout(buyer, [course.id]);
    const { id, totalMinor, discountMinor } = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    const change = (data: Parameters<typeof db.orderItem.update>[0]["data"]) =>
      db.orderItem.update({ where: { id }, data });
    await change({ title: "Unpaid, so it can still change" });

    actAs(buyer);
    await confirmCheckout(fakeProvider.pay(providerOrderRef));
    const frozen = (err: unknown) => databaseMessage(err).includes("the order is paid");
    for (const data of [
      { title: "Another" },
      { totalMinor: totalMinor - 1n, discountMinor: discountMinor + 1n },
      { sellerEarningsMinor: 1n },
      { refundRuleVersion: 2 },
      { refundWindowDays: 0 },
    ]) {
      await expect(change(data), Object.keys(data).join()).rejects.toSatisfy(frozen);
    }
    await expect(db.orderItem.delete({ where: { id } })).rejects.toThrow();
    await change({ fulfillmentStatus: "REFUNDED", refundableUntil: null });
  });

  it("is refunded by the rule it was sold under, whatever rule new sales get", async () => {
    const { buyer, course } = await cartWithCourse();
    const old = await buy(buyer, [course.id]);
    today.rule = 2;
    const later = await createUser();
    const sold = await buy(later, [course.id]);
    const itemOf = (orderId: string) => db.orderItem.findFirstOrThrow({ where: { orderId } });
    const [oldItem, newItem] = [await itemOf(old.orderId), await itemOf(sold.orderId)];
    expect([oldItem.refundRuleVersion, newItem.refundRuleVersion]).toEqual([1, 2]);
    actAs(buyer);
    expect((await requestRefund({ orderItemId: oldItem.id }))?.serverError).toBeUndefined();
    // Nobody has written rule 2, and the sale is not judged by rule 1 instead.
    actAs(later);
    expect((await requestRefund({ orderItemId: newItem.id }))?.serverError).toBeTruthy();
    expect(await db.refund.count()).toBe(1);
  });
});
