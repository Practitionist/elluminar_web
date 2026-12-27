"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { openPrivacyRequest } from "@/actions/privacy";
import { Button } from "@/components/ui/button";
import type { PrivacyRequestKind } from "@/generated/prisma/enums";

const KINDS: Array<[PrivacyRequestKind, string]> = [
  ["EXPORT", "They want a copy"],
  ["CORRECT", "They want a correction"],
  ["ERASE", "They want to be erased"],
];

/** For a complaint about personal data: makes it a request with its own deadline and answers the complaint. */
export function OpenRequest({ complaintId }: { complaintId: string }) {
  const [checked, setChecked] = useState(false);
  const open = useAction(openPrivacyRequest, {
    onSuccess: ({ data }) =>
      data?.mailed
        ? toast.success("Opened under Personal data, and the complaint is answered.")
        : toast.warning("Opened under Personal data, but the answer was not emailed. The daily job tries again."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-4">
      <p className="font-semibold">Make it a request about their data</p>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-primary"
        />
        I made sure that the owner of the account is asking. The email goes to the address of the account.
      </label>
      <div className="flex flex-wrap gap-2">
        {KINDS.map(([kind, label]) => (
          <Button
            key={kind}
            size="sm"
            variant="outline"
            disabled={!checked || open.isPending}
            onClick={() => open.execute({ complaintId, kind, checkedWhoItIs: true })}
          >
            {label}
          </Button>
        ))}
      </div>
    </div>
  );
}
