"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { closePaymentMessage, retryPaymentMessage } from "@/actions/payment-messages";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CLOSE_NOTE_MAX, CLOSE_NOTE_MIN } from "@/lib/commerce/message-words";

const onError = ({ error }: { error: { serverError?: string } }) =>
  toast.error(error.serverError ?? "That did not work.");

export function MessageDecisions({ eventId, attempts, canRetry }: { eventId: string; attempts: number; canRetry: boolean }) {
  const retry = useAction(retryPaymentMessage, {
    onSuccess: ({ data }) => {
      if (data?.outcome === "recovered") toast.success("It worked. The message is handled.");
      else if (data?.outcome === "skipped") toast.warning("The message can't be read, so nothing was done. It left the list.");
      else toast.error("It failed again. The error is below.");
    },
    onError,
  });
  const close = useAction(closePaymentMessage, { onSuccess: () => toast.success("Closed."), onError });
  return (
    <div className="flex flex-wrap items-end gap-3">
      {canRetry ? (
        <Button size="sm" disabled={retry.isPending || close.isPending} onClick={() => retry.execute({ eventId })}>
          Try again
        </Button>
      ) : (
        <p className="text-muted-foreground">It came from the other payment account, so it can&apos;t be tried here.</p>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          close.execute({ eventId, attempts, note: String(new FormData(e.currentTarget).get("note")) });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor={`note-${eventId}`}>Why is nothing left to do? Name nobody.</Label>
          <Input
            id={`note-${eventId}`}
            name="note"
            required
            minLength={CLOSE_NOTE_MIN}
            maxLength={CLOSE_NOTE_MAX}
            className="w-96 max-w-full"
          />
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={retry.isPending || close.isPending}>
          Close it
        </Button>
      </form>
    </div>
  );
}
