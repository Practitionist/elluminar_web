"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { reverseLicensePayment } from "@/actions/license";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const OUTCOME = {
  WAITS_FOR_PAYMENT: "The contract waits for its payment again.",
  OWED: "Students had started, so they keep going and the money is owed. Check that its proforma has the right due date.",
  UNCHANGED: "Whether the contract runs did not change.",
} as const;

export function TakeBackPayment({
  paymentId,
  amount,
  organization,
}: {
  paymentId: string;
  amount: string;
  organization: string;
}) {
  const [open, setOpen] = useState(false);
  const { execute, isPending } = useAction(reverseLicensePayment, {
    onSuccess: ({ data }) => {
      toast.success(`Payment taken back. ${OUTCOME[data.outcome]}`);
      setOpen(false);
    },
    onError: showActionError,
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant="ghost">
            Take back
          </Button>
        }
      />
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Take back a payment recorded by mistake</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            execute({ paymentId, reason: String(new FormData(e.currentTarget).get("reason")) });
          }}
        >
          <p className="text-muted-foreground text-sm">
            {amount} from {organization} will count as never paid. Its invoice gets a credit note.
            This sends no money: if the money did arrive and must go back, this is not the way.
          </p>
          <div className="space-y-2">
            <Label htmlFor="reversalReason">Why (kept on the payment)</Label>
            <Textarea
              id="reversalReason"
              name="reason"
              minLength={10}
              maxLength={500}
              rows={3}
              required
            />
          </div>
          <Button type="submit" disabled={isPending} className="w-full">
            {isPending ? "Saving…" : "Take it back"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
