import { Pill } from "@/components/shared/pill";
import { ReviewStars } from "@/components/shared/review-stars";
import { formatIstDate } from "@/lib/ist";
import type { PublicReview } from "@/lib/reviews/public";

/** One review as everyone sees it. What people typed is plain text: nothing in it becomes HTML or a link. */
export function ReviewText({ review, studio }: { review: PublicReview; studio: string }) {
  const { answer } = review;
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <ReviewStars stars={review.stars} />
        <span className="font-bold break-words">{review.by}</span>
        <span className="text-muted-foreground">
          {formatIstDate(review.writtenAt)}
          {review.editedAt ? `, changed on ${formatIstDate(review.editedAt)}` : ""}
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Pill tone="neutral">{review.source}</Pill>
        {review.passed ? <Pill tone="success">Passed</Pill> : null}
        {review.refunded ? <Pill tone="neutral">This person got a refund</Pill> : null}
      </div>
      <p className="leading-relaxed break-words whitespace-pre-line">{review.body}</p>
      {answer ? (
        <div className="space-y-1 border-l-2 border-border pl-4">
          <p className="font-bold">
            Answer from {studio}
            <span className="font-normal text-muted-foreground">, {formatIstDate(answer.at)}</span>
          </p>
          <p className="leading-relaxed break-words whitespace-pre-line">{answer.text}</p>
          {answer.beforeEdit ? (
            <p className="text-xs text-muted-foreground">The review was changed after this answer.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
