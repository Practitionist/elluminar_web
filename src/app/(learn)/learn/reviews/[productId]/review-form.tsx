"use client";

import { Star } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { saveReview } from "@/actions/reviews";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { REVIEW_NAME_NOTICE } from "@/lib/consent/notices";
import { REVIEW_MAX, REVIEW_MIN } from "@/lib/reviews/rules";
import { cn } from "@/lib/utils";

const STARS = [1, 2, 3, 4, 5];

export function ReviewForm({
  productId,
  kind,
  passed,
  review,
}: {
  productId: string;
  kind: "course" | "project";
  /** Only then is there something true to tick. */
  passed: boolean;
  review: { stars: number; body: string; showName: boolean; saysPassed: boolean } | null;
}) {
  const router = useRouter();
  // Nothing is chosen for the person: no star is filled in and no box is ticked.
  const [stars, setStars] = useState(review?.stars ?? 0);
  const [body, setBody] = useState(review?.body ?? "");
  const { execute, isPending, result } = useAction(saveReview, {
    onSuccess: ({ data }) => {
      toast.success(
        data?.status === "HELD"
          ? "Saved. Our staff read it before it goes online."
          : "Saved. Everyone can read it now.",
      );
      if (data?.nameStaysAway) toast.info("Your name stays away, as you chose in another window. Tick the box again to show it.");
      router.refresh();
    },
    onError: ({ error }) =>
      toast.error(
        error.serverError ??
          error.validationErrors?.body?._errors?.[0] ??
          "That did not work. Check the form and try again.",
      ),
  });
  const length = [...body.trim()].length;
  return (
    <form
      className="space-y-5 rounded-2xl border border-border bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        execute({
          productId,
          stars,
          body,
          showName: form.get("showName") === "on",
          nameWasShown: review?.showName ?? false,
          saysPassed: form.get("saysPassed") === "on",
        });
      }}
    >
      <fieldset>
        <legend className="text-sm font-bold">How many stars do you give this {kind}?</legend>
        <div className="mt-2 flex gap-1">
          {STARS.map((n) => (
            <label
              key={n}
              className="cursor-pointer rounded-md p-1 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="stars"
                value={n}
                required
                checked={stars === n}
                onChange={() => setStars(n)}
                className="sr-only"
              />
              <span className="sr-only">{n === 1 ? "1 star" : `${n} stars`}</span>
              <Star
                aria-hidden
                className={cn("size-7", n <= stars ? "fill-distinction text-distinction" : "text-muted-foreground")}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor="review-body">What was good, what was not, and for whom is it?</Label>
        <Textarea
          id="review-body"
          rows={7}
          required
          value={body}
          onChange={(e) => setBody(e.target.value)}
          aria-describedby="review-hint"
        />
        <p id="review-hint" className="text-xs text-muted-foreground">
          {REVIEW_MIN} to {REVIEW_MAX} characters, now {length}. Don&apos;t name your mentor or other
          students, and leave out phone numbers and email addresses.
        </p>
      </div>
      <label className="flex items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          name="showName"
          // Follows what is stored after each save.
          key={String(review?.showName)}
          defaultChecked={review?.showName ?? false}
          className="mt-0.5 size-4 shrink-0 accent-primary"
        />
        <span>{REVIEW_NAME_NOTICE}</span>
      </label>
      {passed ? (
        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            name="saysPassed"
            defaultChecked={review?.saysPassed ?? false}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <span>Show that I passed this project.</span>
        </label>
      ) : null}
      {result.serverError ? (
        <p role="alert" className="text-sm text-destructive">
          {result.serverError}
        </p>
      ) : null}
      <Button type="submit" disabled={isPending || stars === 0 || length < REVIEW_MIN || length > REVIEW_MAX}>
        {isPending ? "Saving…" : review ? "Save changes" : "Publish review"}
      </Button>
    </form>
  );
}
