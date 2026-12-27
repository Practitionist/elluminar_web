import Link from "next/link";

import { ReviewText } from "@/components/shared/review-text";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { formatIstDateTime } from "@/lib/ist";
import { REVIEW_REMOVAL_REASONS } from "@/lib/reviews/rules";
import { loadStaffReviews, type StaffReview } from "@/lib/reviews/staff";

import { ReviewDecision, ReviewReasonDialog } from "./review-decisions";

export const metadata = { title: "Reviews" };

export default async function AdminReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  await requirePlatformAdmin();
  const asked = Number((await searchParams).page);
  const page = Number.isInteger(asked) && asked > 0 && asked < 10_000 ? asked : 1;
  const { held, reported, takenDown, takenDownTotal, pages, surges } = await loadStaffReviews(page);
  const list = (rows: StaffReview[], actions: (row: StaffReview, about: { reviewId: string; seen: string }) => React.ReactNode) =>
    rows.length === 0 ? (
      <p className="text-sm text-muted-foreground">Nothing now.</p>
    ) : (
      rows.map((row) => (
        <article key={row.review.id} className="space-y-3 rounded-2xl border border-border p-5">
          <h3 className="text-sm font-extrabold break-words">
            {row.title} <span className="font-normal text-muted-foreground">by {row.studio}</span>
          </h3>
          {row.takenDown ? (
            <p className="text-sm text-muted-foreground">
              Taken down {formatIstDateTime(row.takenDown.at)}: {REVIEW_REMOVAL_REASONS[row.takenDown.reason]}.
            </p>
          ) : null}
          {row.reports.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              Reported:{" "}
              {row.reports.map((r) => `${REVIEW_REMOVAL_REASONS[r.reason]} (${r.times})`).join("; ")}
            </p>
          ) : null}
          <ReviewText review={row.review} studio={row.studio} />
          <div className="flex flex-wrap gap-2">
            {actions(row, { reviewId: row.review.id, seen: row.seen.toISOString() })}
          </div>
        </article>
      ))
    );
  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Reviews</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          A review comes down only for a reason on the list. A bad opinion is not one. The rules everyone reads are on{" "}
          <Link href="/how-reviews-work" className="underline underline-offset-4">
            How reviews work
          </Link>
          .
        </p>
      </div>
      {surges.length > 0 ? (
        <section role="note" className="space-y-1 rounded-2xl border border-border bg-muted p-5 text-sm">
          <h2 className="font-extrabold">Many alike in one day, from new accounts</h2>
          <ul className="list-disc pl-5">
            {surges.map((s) => (
              <li key={`${s.productId}-${s.stars}`}>
                {s.title}: {s.reviews} reviews with {s.stars === 1 ? "1 star" : `${s.stars} stars`}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">They are online like every other. Look whether they belong together.</p>
        </section>
      ) : null}
      <section className="space-y-4">
        <h2 className="text-base font-extrabold">Waiting to be read ({held.length})</h2>
        {list(held, (_row, about) => (
          <>
            <ReviewDecision {...about} what="publish" />
            <ReviewReasonDialog {...about} what="review" />
          </>
        ))}
      </section>
      <section className="space-y-4">
        <h2 className="text-base font-extrabold">Reported ({reported.length})</h2>
        {list(reported, (row, about) => (
          <>
            <ReviewDecision {...about} what="keep" />
            <ReviewReasonDialog {...about} what="review" />
            {row.review.answer ? <ReviewReasonDialog {...about} what="answer" /> : null}
          </>
        ))}
      </section>
      <section className="space-y-4">
        <h2 className="text-base font-extrabold">Taken down ({takenDownTotal})</h2>
        {list(takenDown, (_row, about) => (
          <ReviewDecision {...about} what="put-back" />
        ))}
        {pages > 1 ? (
          <nav aria-label="Reviews taken down" className="flex flex-wrap items-center gap-4 text-sm">
            {page > 1 ? (
              <Link href={`/admin/reviews?page=${page - 1}`} className="underline underline-offset-4">
                Newer
              </Link>
            ) : null}
            <span>
              Page {page} of {pages}
            </span>
            {page < pages ? (
              <Link href={`/admin/reviews?page=${page + 1}`} className="underline underline-offset-4">
                Older
              </Link>
            ) : null}
          </nav>
        ) : null}
      </section>
    </div>
  );
}
