"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { closeChatReport, readChatAsStaff, removeChatMessage, setUpChat } from "@/actions/chat";
import { MessageText } from "@/components/chat/message-text";
import { Button } from "@/components/ui/button";
import { formatIstDateTime } from "@/lib/ist";
import { cn } from "@/lib/utils";

const failed = ({ error }: { error: { serverError?: string } }) =>
  void toast.error(error.serverError ?? "That didn't work. Please try again.");

export function SetUpChat({ on }: { on: boolean }) {
  const { execute, isPending } = useAction(setUpChat, {
    onSuccess: () => toast.success("Chat is set up and on."),
    onError: failed,
  });
  return (
    <Button variant={on ? "outline" : "default"} disabled={isPending} onClick={() => execute()}>
      {isPending ? "Setting up…" : on ? "Set up again" : "Set up and turn on"}
    </Button>
  );
}

export function CloseReport({ reportId }: { reportId: string }) {
  const { execute, isPending } = useAction(closeChatReport, {
    onSuccess: () => toast.success("Report closed."),
    onError: failed,
  });
  return (
    <Button variant="outline" disabled={isPending} onClick={() => execute({ reportId })}>
      Close this report
    </Button>
  );
}

type Reason = { reportId: string } | { complaintId: string };

export function StaffTranscript({
  chatId,
  reason,
  messageRef,
}: {
  chatId: string;
  reason: Reason;
  messageRef: string | null;
}) {
  const { execute, isPending, result } = useAction(readChatAsStaff, { onError: failed });
  const { execute: remove, isPending: removing } = useAction(removeChatMessage, {
    onSuccess: () => {
      toast.success("The message is taken down.");
      execute({ chatId, reason });
    },
    onError: failed,
  });
  if (!result.data) {
    return (
      <Button disabled={isPending} onClick={() => execute({ chatId, reason })}>
        {isPending ? "Opening…" : "Read the chat (recorded)"}
      </Button>
    );
  }
  if (result.data.length === 0) return <p className="text-muted-foreground">Nothing was written.</p>;
  return (
    <ol className="border-border max-h-96 space-y-2 overflow-y-auto rounded-xl border p-3" tabIndex={0}>
      {result.data.map((m) => (
        <li
          key={m.providerRef}
          className={cn("rounded-lg p-2", m.providerRef === messageRef && "border-destructive border")}
        >
          <p className="text-muted-foreground text-xs">
            {m.providerRef === messageRef ? "Reported · " : ""}
            {m.author.name} · {formatIstDateTime(m.sentAt)}
            {m.deletedAt ? " · deleted" : ""}
          </p>
          <MessageText body={m.body} />
          {m.deletedAt ? null : (
            <Button
              variant="link"
              size="xs"
              disabled={removing}
              onClick={() => remove({ chatId, messageRef: m.providerRef, reason })}
            >
              Take down
            </Button>
          )}
        </li>
      ))}
    </ol>
  );
}
