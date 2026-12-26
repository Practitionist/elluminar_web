"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { chooseScoresPublic } from "@/actions/consent";
import { Button } from "@/components/ui/button";

export function ScoresChoice({ credentialId, shown }: { credentialId: string; shown: boolean }) {
  const router = useRouter();
  const { execute, isPending } = useAction(chooseScoresPublic, {
    onSuccess: () => {
      toast.success("Saved");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
      <span className="text-muted-foreground">
        {shown
          ? "Anyone with this link or code sees your name, the project and your scores."
          : "Anyone with this link or code sees your name, the project and that you passed. Your scores are hidden."}{" "}
        Your work and your mentor&apos;s feedback are never shown.
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={isPending}
        onClick={() => execute({ credentialId, show: !shown })}
      >
        {shown ? "Hide my scores" : "Show my scores"}
      </Button>
    </div>
  );
}
