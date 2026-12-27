"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { Button } from "@/components/ui/button";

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

export function CheckoutButton({
  email,
  couponCode,
  free,
  disabled,
}: {
  email: string;
  /** The coupon whose new total is on screen. Checkout checks it again. */
  couponCode?: string;
  /** Nothing to pay: the order completes without the payment window. */
  free: boolean;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // One for as long as this cart and coupon are on screen (the parent's keys): a click that is sent twice, or one after
  // the payment window was closed, finds the same order.
  const requestKey = useRef<string | null>(null);

  const confirm = useAction(confirmCheckout, {
    onSuccess: ({ data }) => {
      if (data?.status === "pending") {
        toast.info("Payment received — your access will appear in a moment.");
      } else {
        toast.success("Payment confirmed — you're in!");
      }
      router.push("/learn");
      router.refresh();
    },
    onError: ({ error }) =>
      toast.error(error.serverError ?? "Verification failed — support will follow up."),
  });

  const create = useAction(createCheckout, {
    async onSuccess({ data }) {
      if (!data) return;
      if (data.status === "enrolled") {
        toast.success("You're enrolled. There was nothing to pay.");
        router.push("/learn");
        router.refresh();
        return;
      }
      const ok = await loadRazorpayScript();
      if (!ok) {
        toast.error("Could not load the payment window.");
        setBusy(false);
        return;
      }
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
          confirm.execute({
            providerOrderRef: response.razorpay_order_id,
            providerPaymentRef: response.razorpay_payment_id,
            signature: response.razorpay_signature,
          });
        },
        modal: { ondismiss: () => setBusy(false) },
        theme: { color: "#0a0a0a" },
      });
      rzp.open();
    },
    onError({ error }) {
      toast.error(error.serverError ?? "Checkout failed");
      // Refused, so the next click is a new try. Without an answer the first one may still have arrived.
      if (error.serverError) requestKey.current = null;
      setBusy(false);
    },
  });

  return (
    <Button
      className="w-full rounded-full"
      disabled={disabled || busy || create.isPending || confirm.isPending}
      onClick={() => {
        setBusy(true);
        requestKey.current ??= crypto.randomUUID();
        create.execute({ couponCode, requestKey: requestKey.current });
      }}
    >
      {busy || create.isPending
        ? free
          ? "Enrolling…"
          : "Opening checkout…"
        : confirm.isPending
          ? "Confirming…"
          : free
            ? "Enrol for free"
            : "Checkout"}
    </Button>
  );
}
