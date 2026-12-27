"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { openPaymentWindow } from "@/app/(marketing)/cart/payment-window";
import { Button } from "@/components/ui/button";

/** Pays one unpaid order through the same checkout as the cart. */
export function PayNowButton({ orderId, email }: { orderId: string; email: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const confirm = useAction(confirmCheckout, {
    onSuccess: ({ data }) => {
      if (data?.status === "pending") toast.info("Payment received — your access will appear in a moment.");
      else toast.success("Payment confirmed — you're in!");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Verification failed — support will follow up."),
  });
  const create = useAction(createCheckout, {
    async onSuccess({ data }) {
      if (data?.status !== "payment") return;
      const opened = await openPaymentWindow(data, email, confirm.execute, () => setBusy(false));
      if (!opened) {
        toast.error("Could not load the payment window.");
        setBusy(false);
      }
    },
    onError({ error }) {
      toast.error(error.serverError ?? "Checkout failed");
      setBusy(false);
      router.refresh();
    },
  });

  return (
    <Button
      size="sm"
      className="rounded-full"
      disabled={busy || create.isPending || confirm.isPending}
      onClick={() => {
        setBusy(true);
        create.execute({ orderId });
      }}
    >
      {busy || create.isPending ? "Opening checkout…" : "Pay now"}
    </Button>
  );
}
