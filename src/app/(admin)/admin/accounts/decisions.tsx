"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { blockUser, unblockUser } from "@/actions/accounts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { BLOCK_NOTE_MAX, BLOCK_REASON_CODES, BLOCK_REASONS, type BlockReason, blockWords } from "@/lib/auth/block-reasons";

function useDecision(done: string) {
  const router = useRouter();
  return {
    onSuccess: ({ data }: { data?: { mailed: boolean } }) => {
      if (data?.mailed) toast.success(`${done}, and the person has been told.`);
      else toast.warning(`${done}, but the email did not go out. Write to the person yourself.`);
      router.refresh();
    },
    onError: ({ error }: { error: { serverError?: string } }) => toast.error(error.serverError ?? "That did not work."),
  };
}

export function BlockForm({ userId }: { userId: string }) {
  const [reason, setReason] = useState<BlockReason | null>(null);
  const [note, setNote] = useState("");
  const block = useAction(blockUser, useDecision("Blocked"));
  return (
    <form
      className="space-y-4 border-t border-border pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason && window.confirm("Block this account now? The person is signed out everywhere and gets the email.")) {
          block.execute({ userId, reason, note });
        }
      }}
    >
      <fieldset className="space-y-2">
        <legend className="mb-2 font-semibold">Why do you block this account?</legend>
        {BLOCK_REASON_CODES.map((code) => (
          <label key={code} className="flex items-start gap-2">
            <input type="radio" name="reason" className="mt-1" required checked={reason === code} onChange={() => setReason(code)} />
            <span>{BLOCK_REASONS[code]}</span>
          </label>
        ))}
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor="block-note">What happened, in a sentence (optional). Name nobody else.</Label>
        <Textarea id="block-note" value={note} maxLength={BLOCK_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
      </div>
      {reason ? (
        <p className="break-words">
          <span className="font-semibold">The person reads:</span> {blockWords(reason, note.trim())}
        </p>
      ) : null}
      <Button type="submit" variant="destructive" disabled={!reason || block.isPending}>
        Block this account
      </Button>
    </form>
  );
}

export function UnblockButton({ userId }: { userId: string }) {
  const unblock = useAction(unblockUser, useDecision("Open again"));
  return (
    <Button size="sm" disabled={unblock.isPending} onClick={() => unblock.execute({ userId })}>
      Open this account again
    </Button>
  );
}
