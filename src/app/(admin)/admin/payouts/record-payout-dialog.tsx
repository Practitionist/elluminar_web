"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { recordPayout } from "@/actions/ops";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function RecordPayoutDialog({
  ledgerAccountId,
  ownerName,
  eligibleRupees,
  alreadySentMaxRupees,
}: {
  ledgerAccountId: string;
  ownerName: string;
  eligibleRupees: number;
  /** The most that can be recorded, and only for money that has already left the bank. */
  alreadySentMaxRupees: number;
}) {
  const [open, setOpen] = useState(false);
  const [alreadySent, setAlreadySent] = useState(false);
  const { execute, isPending } = useAction(recordPayout, {
    onSuccess: () => {
      toast.success("Payout recorded");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm">Record payout</Button>} />
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Payout to {ownerName}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            execute({
              ledgerAccountId,
              amountRupees: Number(form.get("amount")),
              reference: String(form.get("reference") ?? ""),
              alreadySent,
            });
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="amount">Amount (₹), up to {eligibleRupees.toLocaleString("en-IN")}</Label>
            <Input
              id="amount"
              name="amount"
              type="number"
              min={1}
              max={alreadySent ? alreadySentMaxRupees : eligibleRupees}
              step="0.01"
              defaultValue={eligibleRupees || undefined}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="reference">Bank/UPI reference</Label>
            <Input
              id="reference"
              name="reference"
              placeholder="UTR / transaction id"
              minLength={4}
              maxLength={120}
              required
            />
          </div>
          {alreadySentMaxRupees > eligibleRupees && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={alreadySent}
                onChange={(e) => setAlreadySent(e.target.checked)}
              />
              I have already sent this money, before some of it was put on hold or given back. Record it, up to ₹
              {alreadySentMaxRupees.toLocaleString("en-IN")}, so it is not paid twice.
            </label>
          )}
          <Button type="submit" disabled={isPending} className="w-full">
            {isPending ? "Recording…" : "Record as paid"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
