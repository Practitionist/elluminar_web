import Link from "next/link";

import { ReviewStars } from "@/components/shared/review-stars";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { ownReviews } from "@/lib/reviews/own";

export const metadata = { title: "Your reviews" };

/** What the person wrote, and what they could write about. */
export default async function OwnReviewsPage() {
  const { user } = await requireUser("/learn/reviews");
  const { written, open } = await ownReviews(user.id);
  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Your reviews</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Tell others what a course or project was like.{" "}
          <Link href="/how-reviews-work" className="underline underline-offset-4">
            How reviews work
          </Link>
        </p>
      </div>
      <section className="space-y-3">
        <h2 className="text-base font-extrabold">You wrote</h2>
        {written.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing yet.</p>
        ) : (
          written.map((review) => (
            <div
              key={review.productId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 text-sm"
            >
              <div className="min-w-0 space-y-1">
                <p className="font-bold break-words">{review.title}</p>
                <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  <ReviewStars stars={review.stars} />
                  <span>{review.state}</span>
                </div>
              </div>
              <Button render={<Link href={`/learn/reviews/${review.productId}`} />} size="sm" variant="outline">
                Open
              </Button>
            </div>
          ))
        )}
      </section>
      <section className="space-y-3">
        <h2 className="text-base font-extrabold">You can review</h2>
        {open.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing now. A course appears here once you have finished a third of it, and a project after its final marking.
          </p>
        ) : (
          open.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 text-sm"
            >
              <p className="min-w-0 font-bold break-words">{item.title}</p>
              <Button render={<Link href={`/learn/reviews/${item.id}`} />} size="sm">
                Write a review
              </Button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
