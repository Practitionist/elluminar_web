"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { finishPrivacyRequest } from "@/actions/privacy";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function FinishForm({ requestId, canBeDone }: { requestId: string; canBeDone: boolean }) {
  const [note, setNote] = useState("");
  const finish = useAction(finishPrivacyRequest, {
    onSuccess: ({ data }) =>
      data?.mailed
        ? toast.success("Closed, and the person has been told.")
        : toast.warning("Closed, but the email did not go out. Write to the person yourself."),
    onError: ({ error }) => toast.error(error.serverError ?? "Write a sentence first."),
  });
  const disabled = finish.isPending || note.trim().length < 10;
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <div className="space-y-1.5">
        <Label htmlFor={`note-${requestId}`}>
          {canBeDone ? "What was done, or why not" : "Why we can't erase this account"}. The person gets exactly this. It is
          kept for good, so write no name, address or phone number.
        </Label>
        <Textarea id={`note-${requestId}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
      </div>
      <div className="flex flex-wrap gap-2">
        {canBeDone ? (
          <Button size="sm" disabled={disabled} onClick={() => finish.execute({ requestId, outcome: "DONE", note })}>
            Done: tell the person
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => {
            if (window.confirm("Refuse this request and tell the person why?")) {
              finish.execute({ requestId, outcome: "REFUSED", note });
            }
          }}
        >
          Refuse it
        </Button>
      </div>
    </div>
  );
}
