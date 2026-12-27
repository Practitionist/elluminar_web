import Link from "next/link";

import { RatingStars } from "@/components/shared/rating-stars";
import { ReportReviewDialog } from "@/components/shared/report-review-dialog";
import { ReviewText } from "@/components/shared/review-text";
import { type ProductReviews as Loaded, SHOWN_AT_MOST } from "@/lib/reviews/public";

/** So many are open; the rest is one click away. */
const OPEN = 10;

/** The reviews on the page of a course or project. Nothing at all while there are none. */
export function ProductReviews({ loaded, studio }: { loaded: Loaded; studio: string }) {
  const { reviews, rating } = loaded;
  if (reviews.length === 0) return null;
  const list = (part: Loaded["reviews"]) => (
    <ul className="space-y-4">
      {part.map((review) => (
        <li key={review.id} className="space-y-2 rounded-2xl border border-border bg-card p-5">
          <ReviewText review={review} studio={studio} />
          <ReportReviewDialog reviewId={review.id} />
        </li>
      ))}
    </ul>
  );
  const more = reviews.slice(OPEN);
  return (
    <section aria-labelledby="reviews">
      <h2 id="reviews" className="mt-10 font-display text-2xl font-medium tracking-tight">
        Reviews
      </h2>
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        {rating ? (
          <span className="inline-flex items-center gap-1.5">
            <RatingStars rating={rating.average} className="text-base" />
            <span>
              out of 5, from {rating.count} reviews
              {rating.count > SHOWN_AT_MOST ? `. The newest ${SHOWN_AT_MOST} are below` : ""}
            </span>
          </span>
        ) : null}
        <Link href="/how-reviews-work" className="underline underline-offset-4">
          How reviews work
        </Link>
      </p>
      <div className="mt-4 space-y-4">
        {list(reviews.slice(0, OPEN))}
        {more.length > 0 ? (
          <details>
            <summary className="cursor-pointer text-sm font-bold">Show {more.length} more</summary>
            <div className="mt-4">{list(more)}</div>
          </details>
        ) : null}
      </div>
    </section>
  );
}
