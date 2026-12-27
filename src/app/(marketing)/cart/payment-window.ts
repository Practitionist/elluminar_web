"use client";

import type { createCheckout } from "@/actions/checkout";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

async function loadRazorpayScript(): Promise<boolean> {
  if (window.Razorpay) return true;
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

type Checkout = NonNullable<Extract<Awaited<ReturnType<typeof createCheckout>>, { data?: unknown }>["data"]>;

/** Opens the provider's payment window for what `createCheckout` answered. False when it could not be loaded. */
export async function openPaymentWindow(
  data: Extract<Checkout, { status: "payment" }>,
  email: string,
  onPaid: (paid: { providerOrderRef: string; providerPaymentRef: string; signature: string }) => void,
  onDismiss: () => void,
): Promise<boolean> {
  if (!(await loadRazorpayScript())) return false;
  const payload = data.checkout as {
    keyId: string;
    razorpayOrderId: string;
    amount: number;
    currency: string;
    prefill?: Record<string, string>;
  };
  const rzp = new window.Razorpay!({
    key: payload.keyId,
    order_id: payload.razorpayOrderId,
    amount: payload.amount,
    currency: payload.currency,
    name: "elluminar",
    prefill: { email, ...payload.prefill },
    handler: (response: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
    }) => {
      onPaid({
        providerOrderRef: response.razorpay_order_id,
        providerPaymentRef: response.razorpay_payment_id,
        signature: response.razorpay_signature,
      });
    },
    modal: { ondismiss: onDismiss },
    theme: { color: "#0a0a0a" },
  });
  rzp.open();
  return true;
}
