"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { recordDarkPatternCheck } from "@/actions/company";
import { Button } from "@/components/ui/button";

export function DarkPatternCheckButton() {
  const { execute, isPending } = useAction(recordDarkPatternCheck, {
    onSuccess: () => toast.success("Recorded. The contact page shows it now."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Button
      variant="outline"
      disabled={isPending}
      onClick={() => {
        if (
          window.confirm(
            "Publish on the site that every screen was checked today and none misleads people?",
          )
        ) {
          execute({ confirmed: true });
        }
      }}
    >
      Record today&apos;s check
    </Button>
  );
}
