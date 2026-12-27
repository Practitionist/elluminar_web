import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { needsALook, REVIEW_REMOVAL_REASONS } from "@/lib/reviews/rules";
import { findReviewedProduct, hasPassed, reviewStanding, standingText } from "@/lib/reviews/standing";
import { parseUuidParam } from "@/lib/route-params";

import { DeleteReviewButton } from "./delete-review-button";
import { ReviewForm } from "./review-form";

export const metadata = { title: "Review" };

export default async function ReviewPage({ params }: { params: Promise<{ productId: string }> }) {
  const productId = parseUuidParam((await params).productId);
  const { user } = await requireUser(`/learn/reviews/${productId}`);
  const product = await findReviewedProduct(productId);
  if (!product) notFound();
  const [row, standing] = await Promise.all([
    db.productReview.findUnique({ where: { userId_productId: { userId: user.id, productId } } }),
    reviewStanding(db, user.id, product),
  ]);
  const review = row?.body ? { ...row, body: row.body } : null;
  // The title of something the person never had is not for this page.
  if (!review && !standing.may && standing.why === "no-proof") notFound();
  const passed = product.type === "PROJECT" && (await hasPassed(db, user.id, productId));
  const insider = !standing.may && standing.why === "insider";
  const mayWrite = standing.may || (review !== null && !insider);

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div>
        <Link
          href="/learn/reviews"
          className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          Your reviews
        </Link>
        <h1 className="mt-2 font-display text-2xl font-medium tracking-tight break-words sm:text-3xl">
          {review ? "Your review" : "Write a review"}: {product.title}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Anyone can read it. You can change or delete it at any time.{" "}
          <Link href="/how-reviews-work" className="underline underline-offset-4">
            How reviews work
          </Link>
        </p>
      </div>

      {review?.status === "HELD" ? (
        <p role="note" className="rounded-2xl border border-border bg-muted px-5 py-4 text-sm">
          Our staff read this review before it goes online, because{" "}
          {needsALook(review.body)
            ? "its text may hold an insult, a phone number or an email address"
            : "we took an earlier text of it down"}
          . Your stars play no part in that.
        </p>
      ) : null}
      {review?.status === "TAKEN_DOWN" && review.takenDownReason ? (
        <p role="note" className="rounded-2xl border border-border bg-muted px-5 py-4 text-sm">
          We took this review down. {REVIEW_REMOVAL_REASONS[review.takenDownReason]}. Change it below and send it again, or
          write to us on the{" "}
          <Link href="/complaints" className="underline underline-offset-4">
            complaints page
          </Link>{" "}
          if you don&apos;t agree.
        </p>
      ) : null}
      {standing.may || (review && !insider) ? null : (
        <p role="note" className="rounded-2xl border border-border bg-muted px-5 py-4 text-sm">
          {standingText(standing.why, product.type)}
          {review ? " Your review is not shown and does not count. You can delete it." : ""}
        </p>
      )}
      {review && insider ? (
        <p className="text-sm leading-relaxed break-words whitespace-pre-line">{review.body}</p>
      ) : null}

      {mayWrite ? (
        <ReviewForm
          productId={productId}
          kind={product.type === "COURSE" ? "course" : "project"}
          passed={passed}
          review={
            review && {
              stars: review.stars,
              body: review.body,
              showName: review.showName,
              saysPassed: review.saysPassed,
            }
          }
        />
      ) : null}
      {review ? <DeleteReviewButton productId={productId} /> : null}
    </div>
  );
}
