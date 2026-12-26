"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { requestAppeal } from "@/actions/appeals";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function AppealForm({
  projectInstanceId,
  until,
}: {
  projectInstanceId: string;
  until: string;
}) {
  const router = useRouter();
  const { execute, isPending } = useAction(requestAppeal, {
    onSuccess: () => {
      toast.success("Appeal sent");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <details className="border-border mt-3 rounded-2xl border p-4 text-sm">
      <summary className="cursor-pointer font-bold">Think the marking is wrong? Appeal it</summary>
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
          if (reason.length < 20) {
            toast.error("Say in a sentence or two what was marked wrongly.");
            return;
          }
          execute({ projectInstanceId, reason });
        }}
      >
        <p className="text-muted-foreground">
          You can appeal once, until {until}. Our team decides. If they accept, a different mentor
          marks the same work once more, and that result is final. It costs you nothing.
        </p>
        <Label htmlFor="appeal-reason">Which criteria were marked wrongly, and why?</Label>
        <Textarea id="appeal-reason" name="reason" rows={4} maxLength={3000} required />
        <Button type="submit" disabled={isPending}>
          {isPending ? "Sending…" : "Send appeal"}
        </Button>
      </form>
    </details>
  );
}
