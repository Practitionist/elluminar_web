"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useId } from "react";
import { toast } from "sonner";

import { answerReview } from "@/actions/reviews";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ANSWER_MAX } from "@/lib/reviews/rules";

export function AnswerForm({ tenantSlug, reviewId, seen }: { tenantSlug: string; reviewId: string; seen: string }) {
  const router = useRouter();
  const id = useId();
  const { execute, isPending } = useAction(answerReview, {
    onSuccess: () => {
      toast.success("Your answer is online.");
      router.refresh();
    },
    onError: ({ error }) =>
      toast.error(error.serverError ?? error.validationErrors?.answer?._errors?.[0] ?? "That did not work. Try again."),
  });
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-bold">Answer</summary>
      <form
        className="mt-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const answer = String(new FormData(e.currentTarget).get("answer") ?? "");
          execute({ tenantSlug, reviewId, seen: new Date(seen), answer });
        }}
      >
        <Label htmlFor={id}>Your answer. Everyone can read it, and you can&apos;t change it later.</Label>
        <Textarea id={id} name="answer" rows={4} required minLength={2} maxLength={ANSWER_MAX} />
        <p className="text-xs text-muted-foreground">
          Don&apos;t say who the person is or anything about their results.
        </p>
        <Button type="submit" size="sm" disabled={isPending}>
          {isPending ? "Sending…" : "Publish answer"}
        </Button>
      </form>
    </details>
  );
}
