"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { chooseContentNamePublic } from "@/actions/consent";
import { Button } from "@/components/ui/button";

export function ContentNameChoice({ shown }: { shown: boolean }) {
  const router = useRouter();
  const { execute, isPending } = useAction(chooseContentNamePublic, {
    onSuccess: () => {
      toast.success("Saved");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="font-bold">
        {shown ? "You agreed to show your name." : "Your name is not shown."}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={isPending}
        onClick={() => execute({ show: !shown })}
      >
        {shown ? "Stop showing my name" : "I agree, show my name"}
      </Button>
    </div>
  );
}
