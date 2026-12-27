"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { preparePayout, recordPayoutPaid, releasePayout } from "@/actions/payouts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function PreparePayoutButton({ ledgerAccountId }: { ledgerAccountId: string }) {
  const { execute, isPending } = useAction(preparePayout, {
    onSuccess: () => toast.success("Payout prepared. Check its lines, then pay it at the bank."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Button size="sm" disabled={isPending} onClick={() => execute({ ledgerAccountId })}>
      {isPending ? "Preparing…" : "Prepare payout"}
    </Button>
  );
}

/** What staff do with a prepared payout: enter the bank reference, or give its lines back. */
export function PreparedPayoutActions({ payoutId }: { payoutId: string }) {
  const [refused, setRefused] = useState(false);
  const paid = useAction(recordPayoutPaid, {
    onSuccess: () => toast.success("Payout recorded"),
    onError: ({ error }) =>
      toast.error(
        error.serverError ?? error.validationErrors?.reference?._errors?.[0] ?? "Failed",
      ),
  });
  const release = useAction(releasePayout, {
    onSuccess: () => toast.success("Everything in it goes into the next payout."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const busy = paid.isPending || release.isPending;
  const field = `${refused ? "reason" : "reference"}-${payoutId}`;

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const value = String(new FormData(e.currentTarget).get("value") ?? "");
        if (refused) release.execute({ payoutId, outcome: "FAILED", reason: value });
        else paid.execute({ payoutId, reference: value });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor={field}>
          {refused ? "What did the bank say?" : "Bank or UPI reference, once you have sent the money"}
        </Label>
        <Input
          key={field}
          id={field}
          name="value"
          placeholder={refused ? undefined : "UTR / transaction id"}
          minLength={refused ? 3 : 4}
          maxLength={refused ? 500 : 120}
          required
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {refused ? "Record as failed" : "Record as paid"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => setRefused(!refused)}
        >
          {refused ? "Back" : "The transfer failed"}
        </Button>
        {refused ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => release.execute({ payoutId, outcome: "CANCELLED" })}
          >
            Cancel this payout
          </Button>
        )}
      </div>
    </form>
  );
}
