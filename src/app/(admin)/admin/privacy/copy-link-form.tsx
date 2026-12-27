"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { sendDataCopyLink } from "@/actions/privacy";
import { Button } from "@/components/ui/button";
import { COPY_LINK_HOURS, IDENTITY_CHECKS, type IdentityCheck } from "@/lib/privacy/words";

/** For somebody who can't sign in: staff say how they checked who it is, and the link goes to the address of the account. */
export function CopyLinkForm({ requestId, isOn }: { requestId: string; isOn: boolean }) {
  const [checkedBy, setCheckedBy] = useState<IdentityCheck | null>(null);
  const send = useAction(sendDataCopyLink, {
    onSuccess: ({ data }) =>
      data?.mailed
        ? toast.success("The link is on its way to the address of the account.")
        : toast.warning("The email did not go out. Try again later."),
    onError: ({ error }) => toast.error(error.serverError ?? "Say first how you checked who it is."),
  });
  if (!isOn) {
    return <p className="border-t border-border pt-3">To send somebody who can&apos;t sign in a link to their copy, turn on privacy-requests on the Flags page.</p>;
  }
  return (
    <fieldset className="space-y-2 border-t border-border pt-3">
      <legend className="sr-only">Send a link to the copy</legend>
      <p className="font-semibold">If they can&apos;t sign in: how did you check who is asking?</p>
      {Object.entries(IDENTITY_CHECKS).map(([key, label]) => (
        <label key={key} className="flex items-start gap-2">
          <input
            type="radio"
            name={`check-${requestId}`}
            checked={checkedBy === key}
            onChange={() => setCheckedBy(key as IdentityCheck)}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          {label}
        </label>
      ))}
      <p className="text-muted-foreground">
        We store which of these it was, and nothing else. Keep no document. The link goes only to the address of the account,
        works once and ends after {COPY_LINK_HOURS} hours. Don&apos;t send it if somebody else may be reading that mailbox.
      </p>
      <Button
        size="sm"
        disabled={!checkedBy || send.isPending}
        onClick={() => checkedBy && send.execute({ requestId, checkedBy })}
      >
        Send the link
      </Button>
    </fieldset>
  );
}
