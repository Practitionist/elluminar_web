"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { chooseMentorNamePublic } from "@/actions/consent";
import { Button } from "@/components/ui/button";

export function MentorNameChoice({ shown }: { shown: boolean }) {
  const router = useRouter();
  const { execute, isPending } = useAction(chooseMentorNamePublic, {
    onSuccess: () => {
      toast.success("Saved");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <span className="font-bold">
        {shown ? "Your name is shown." : "Your name is not shown."}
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
