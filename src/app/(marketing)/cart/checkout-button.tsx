"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { Button } from "@/components/ui/button";

import { openPaymentWindow } from "./payment-window";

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
      const opened = await openPaymentWindow(data, email, confirm.execute, () => setBusy(false));
      if (!opened) {
        toast.error("Could not load the payment window.");
        setBusy(false);
      }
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
