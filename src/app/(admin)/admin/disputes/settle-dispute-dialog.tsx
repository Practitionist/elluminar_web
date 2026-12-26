"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { reviewHeldDispute, settleHeldDispute } from "@/actions/disputes";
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

const CHOICES = [
  {
    decision: "MONEY_KEPT",
    label: "The customer did not get this money back",
    effect: "The hold ends. Nothing else changes.",
  },
  {
    decision: "MONEY_RETURNED",
    label: "The customer got all of it back",
    effect:
      "The sale is reversed for good: access ends, a credit note is issued and the seller's share is taken back.",
  },
] as const;

export function SettleDisputeDialog({
  disputeId,
  reference,
}: {
  disputeId: string;
  reference: string;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const review = useAction(reviewHeldDispute, {
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const settle = useAction(settleHeldDispute, {
    onSuccess: () => {
      toast.success("Recorded");
      setOpen(false);
    },
    onError: ({ error }) =>
      toast.error(
        error.serverError ?? "Say how you know, in a sentence of at least 10 characters.",
      ),
  });
  const facts = review.result.data;
  const nothingAllowed = facts && facts.choices.kept !== null && facts.choices.returned !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) review.execute({ disputeId });
      }}
    >
      <DialogTrigger
        render={
          <Button size="sm" variant="outline">
            Settle…
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>What happened with {reference}?</DialogTitle>
        </DialogHeader>
        {facts ? (
          <div className="space-y-4 text-sm">
            <p>{facts.razorpay}</p>
            <p className="text-muted-foreground">{facts.books}</p>
            {nothingAllowed ? (
              <p className="font-medium">
                Neither answer can be recorded here. The payment stays on hold until a developer
                corrects the books.
              </p>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="dispute-note">How do you know? (kept with the dispute)</Label>
                <Textarea
                  id="dispute-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={1000}
                  required
                />
              </div>
            )}
            {CHOICES.map(({ decision, label, effect }) => {
              const refusal =
                decision === "MONEY_KEPT" ? facts.choices.kept : facts.choices.returned;
              return (
                <div key={decision} className="space-y-1">
                  <Button
                    variant="outline"
                    className="w-full whitespace-normal"
                    disabled={refusal !== null || settle.isPending || note.trim().length < 10}
                    onClick={() => settle.execute({ disputeId, decision, note })}
                  >
                    {label}
                  </Button>
                  <p className="text-muted-foreground text-xs">{refusal ?? effect}</p>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {review.isPending ? "Asking Razorpay…" : "Close this and try again."}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
