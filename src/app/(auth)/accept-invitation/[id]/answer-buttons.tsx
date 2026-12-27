"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { acceptInvitation, declineInvitation } from "@/actions/tenant";
import { Button } from "@/components/ui/button";

export function AnswerButtons({ token, notice }: { token: string; notice?: string }) {
  const router = useRouter();
  const accept = useAction(acceptInvitation, {
    onSuccess: ({ data }) => {
      toast.success("Welcome aboard!");
      router.push(data?.destination ?? "/studio");
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Could not accept the invitation"),
  });
  const decline = useAction(declineInvitation, {
    onSuccess: () => {
      toast.success("You declined the invitation.");
      router.push("/");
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
