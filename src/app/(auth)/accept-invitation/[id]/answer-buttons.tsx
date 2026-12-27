"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { acceptInvitation, declineInvitation } from "@/actions/tenant";
import { Button } from "@/components/ui/button";
import { afterAnswerPath } from "@/lib/auth/safe-redirect";

export function AnswerButtons({
  token,
  notice,
  next,
}: {
  token: string;
  notice?: string;
  /** Only when the person came from their list of waiting invitations: where they were going. */
  next?: string;
}) {
  const router = useRouter();
  const accept = useAction(acceptInvitation, {
    onSuccess: ({ data }) => {
      toast.success("Welcome aboard!");
      const joined = data?.destination ?? "/studio";
      router.push(next ? afterAnswerPath(next, joined) : joined);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Could not accept the invitation"),
  });
  const decline = useAction(declineInvitation, {
    onSuccess: () => {
      toast.success("You declined the invitation.");
      router.push(next ? afterAnswerPath(next) : "/");
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Could not decline the invitation"),
  });
  const busy = accept.isPending || decline.isPending;

  return (
    <div className="flex gap-3">
      <Button
        onClick={() => accept.execute({ token, notice })}
        disabled={busy}
        className="flex-1 rounded-full"
      >
        {accept.isPending ? "Joining…" : "Accept invitation"}
      </Button>
      <Button
        variant="outline"
        onClick={() => {
          if (window.confirm("Decline? To join later you would need a new invitation.")) {
            decline.execute({ token, notice });
          }
        }}
        disabled={busy}
        className="flex-1 rounded-full"
      >
        Decline
      </Button>
    </div>
  );
}
