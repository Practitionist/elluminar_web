"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { moveStudentsToContract } from "@/actions/trial";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";

export function MoveStudentsForm({
  trialId,
  contracts,
}: {
  trialId: string;
  /** `missing`: courses of the trial that this contract does not include. */
  contracts: Array<{ id: string; label: string; missing: string[] }>;
}) {
  const [licenseId, setLicenseId] = useState(contracts[0]?.id ?? "");
  const [inAnotherGroup, setInAnotherGroup] = useState<string[]>([]);
  const missing = contracts.find((c) => c.id === licenseId)?.missing ?? [];
  const { execute, isPending } = useAction(moveStudentsToContract, {
    onSuccess: ({ data }) => {
      setInAnotherGroup(data.inAnotherGroup);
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
        execute({ trialId, licenseId });
      }}
    >
      <select
        value={licenseId}
        onChange={(e) => setLicenseId(e.target.value)}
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
      {missing.length > 0 && (
        <p className="basis-full text-sm font-bold">
          This contract does not include: {missing.join(", ")}. The students lose{" "}
          {missing.length === 1 ? "it" : "them"} when the trial ends.
        </p>
      )}
      {inAnotherGroup.length > 0 && (
        <div className="basis-full text-sm">
          <p className="font-bold">
            Seated on the contract, but left in the group they already have on it. Their unfinished
            projects from the trial end with it. Check each with the college:
          </p>
          <ul className="list-disc pl-5">
            {inAnotherGroup.map((person) => (
              <li key={person}>{person}</li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}
