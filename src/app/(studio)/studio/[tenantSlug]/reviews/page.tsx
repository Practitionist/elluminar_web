import Link from "next/link";

import { ReviewText } from "@/components/shared/review-text";
import { requireStudioTenant } from "@/lib/auth/session";
import { loadStudioReviews } from "@/lib/reviews/staff";

import { AnswerForm } from "./answer-form";

export const metadata = { title: "Reviews" };

export default async function StudioReviewsPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { tenant } = await requireStudioTenant(tenantSlug, "reviews.answer");
  const rows = await loadStudioReviews(tenant.id);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Reviews</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          What people say about your courses and projects. You can answer each review once, in public. You can&apos;t delete
          one: if it breaks a rule, report it on the page of the course or project.{" "}
          <Link href="/how-reviews-work" className="underline underline-offset-4">
            How reviews work
          </Link>
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No reviews yet.</p>
      ) : (
        rows.map(({ review, seen, title }) => (
          <article key={review.id} className="space-y-3 rounded-2xl border border-border bg-card p-5">
            <h2 className="text-sm font-extrabold break-words">{title}</h2>
            <ReviewText review={review} studio={tenant.displayName} />
            {review.answer ? null : (
              <AnswerForm tenantSlug={tenantSlug} reviewId={review.id} seen={seen.toISOString()} />
            )}
          </article>
        ))
      )}
    </div>
  );
}
