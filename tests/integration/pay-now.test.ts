import { describe, expect, it } from "vitest";

import { createCheckout } from "@/actions/checkout";
import { ORDER_OUT_OF_DATE } from "@/lib/commerce/pay-now";
import { db } from "@/lib/db";

import { startCheckout } from "./support/checkout";
import { createCourse, createTenant, createUser } from "./support/fixtures";
import { actAs } from "./support/session";

async function unpaidOrder() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id, { priceMinor: 99_900n });
  const buyer = await createUser();
  const { orderId } = await startCheckout(buyer, [course.id]);
  // "Pay now" does not depend on the cart.
  await db.cartItem.deleteMany({ where: { cart: { userId: buyer.id } } });
  return { course, buyer, orderId };
}

describe("pay now", () => {
  it("pays exactly that order, without making another", async () => {
    const { buyer, orderId } = await unpaidOrder();

    actAs(buyer);
    const result = await createCheckout({ orderId });

    expect(result?.data).toMatchObject({ status: "payment", orderId });
    expect(await db.order.count({ where: { userId: buyer.id } })).toBe(1);
    expect(await db.payment.count({ where: { orderId } })).toBe(1);
  });

  it("refuses someone else's order", async () => {
    const { orderId } = await unpaidOrder();

    actAs(await createUser());
    expect((await createCheckout({ orderId }))?.serverError).toBe("Order not found.");
    expect(await db.order.count()).toBe(1);
  });

  it("refuses, and makes no new order, once the price has changed", async () => {
    const { course, buyer, orderId } = await unpaidOrder();
    await db.price.updateMany({ where: { productId: course.id }, data: { amountMinor: 120_000n } });

    actAs(buyer);
    expect((await createCheckout({ orderId }))?.serverError).toBe(ORDER_OUT_OF_DATE);
    expect(await db.order.count({ where: { userId: buyer.id } })).toBe(1);
  });
});
