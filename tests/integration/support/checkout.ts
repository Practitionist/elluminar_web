import { NextRequest } from "next/server";
import { expect } from "vitest";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { POST as razorpayWebhook } from "@/app/api/webhooks/razorpay/route";
import { db } from "@/lib/db";

import { fakeProvider } from "./fake-provider";
import { setCartToCourses, TEST_SETTINGS, type TestUser } from "./fixtures";
import { actAs } from "./session";

/** Cart → pending order. Returns our order id and the provider's order ref. */
export async function startCheckout(user: TestUser, courseIds: string[]) {
  await setCartToCourses(user.id, courseIds);
  actAs(user);
  const result = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
  expect(result?.serverError, "createCheckout").toBeUndefined();
  const orderId = result!.data!.orderId;
  const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
  return { orderId, providerOrderRef: payment.providerOrderRef! };
}

/** Cart → paid at the provider → confirmed through the browser path. */
export async function buy(user: TestUser, courseIds: string[]) {
  const checkout = await startCheckout(user, courseIds);
  const paid = fakeProvider.pay(checkout.providerOrderRef);
  actAs(user);
  const confirmed = await confirmCheckout(paid);
  expect(confirmed?.serverError, "confirmCheckout").toBeUndefined();
  expect(confirmed?.data?.status).toBe("confirmed");
  return { ...checkout, ...paid };
}

/** Delivers a signed Razorpay event to the real webhook route. */
export async function deliverWebhook(
  event: unknown,
  eventId: string,
  secret: "current" | "previous" | "unknown" = "current",
) {
  const { rawBody, signature } = fakeProvider.signWebhook(event, secret);
  return razorpayWebhook(
    new NextRequest("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      body: rawBody,
      headers: { "x-razorpay-signature": signature, "x-razorpay-event-id": eventId },
    }),
  );
}
