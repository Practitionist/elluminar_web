import "server-only";

import type { PaymentProvider } from "@/lib/payments/provider";
import { razorpayProvider } from "@/lib/payments/razorpay";

/** Active provider selection; a second provider would slot in behind the same interface. */
export function getPaymentProvider(): PaymentProvider {
  return razorpayProvider;
}

export type { PaymentProvider } from "@/lib/payments/provider";
export { toPaymentMethod } from "@/lib/payments/provider";
