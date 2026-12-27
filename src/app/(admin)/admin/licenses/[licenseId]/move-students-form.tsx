"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { moveStudentsToContract } from "@/actions/trial";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";

export function MoveStudentsForm({
  trialId,
  contracts,
}: {
  trialId: string;
  contracts: Array<{ id: string; label: string }>;
}) {
  const { execute, isPending } = useAction(moveStudentsToContract, {
    onSuccess: ({ data }) => {
      toast.success(`Moved: ${data.moved}. There already: ${data.alreadyThere}.`);
      if (data.notMoved > 0) {
        toast.warning(`Not moved: ${data.notMoved}. The contract may have too few seats.`);
      }
    },
    onError: showActionError,
  });
  if (contracts.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        There is no active contract yet for the same program or for courses that ends after this
        trial.
      </p>
    );
  }
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const licenseId = String(new FormData(e.currentTarget).get("licenseId"));
        execute({ trialId, licenseId });
      }}
    >
      <select
        name="licenseId"
        aria-label="Contract"
        className="border-border bg-background h-9 rounded-lg border px-2 text-sm"
      >
        {contracts.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      <Button type="submit" disabled={isPending}>
        {isPending ? "Moving…" : "Move the students"}
      </Button>
    </form>
  );
}
