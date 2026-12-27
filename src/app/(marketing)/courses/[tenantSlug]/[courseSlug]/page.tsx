import type { Metadata } from "next";
import { CheckCircle2, FileText, HelpCircle, Play } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { AddToCartButton } from "@/components/catalog/add-to-cart-button";
import { EnrolFreeButton } from "@/components/catalog/enrol-free-button";
import { NotifyMe } from "@/components/catalog/notify-me";
import { OwnedProvider, UnlessOwned } from "@/components/catalog/owned";
import { GradientThumb, Pill } from "@/components/shared";
import { FormattedText } from "@/components/shared/formatted-text";
import { JsonLd } from "@/components/shared/json-ld";
import { ProductReviews } from "@/components/shared/product-reviews";
import { env } from "@/env";
import { canOpenItem, canPreviewItem, isPublicItem } from "@/lib/catalog-visibility";
import { cohortSaleBlocker } from "@/lib/commerce/cohort-seats";
import { seatRefundableUntil } from "@/lib/commerce/course-refund";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
import { joinNames, NAMED_MEMBER, publicInstructorNames } from "@/lib/content-names";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { seatsLeft } from "@/lib/interests/offer";
import { opensAsPreview } from "@/lib/learning/lesson-fields";
import { markdownToText } from "@/lib/markdown";
import { loadProductReviews } from "@/lib/reviews/public";
import { courseJsonLd } from "@/lib/seo/course-json-ld";
import { shareMetadata, shortText, unsharedMetadata } from "@/lib/seo/share";
import { PICTURE_SELECT, pictureOf } from "@/lib/ui/picture";
import { PRIOR_PRICE_NOTE, priceDisplay, type PriceDisplay } from "@/lib/ui/price";
import { cn } from "@/lib/utils";

/**
 * The course, or null unless this visitor may open it. Shared by the page and its metadata. One that is not published
 * opens for its studio and for staff only, as a preview of what a buyer will see.
 */
const loadCourse = cache(async (tenantSlug: string, courseSlug: string) => {
  const course = await db.course.findFirst({
    where: { organization: { slug: tenantSlug }, product: { slug: courseSlug } },
    include: {
      organization: { select: { slug: true, displayName: true, status: true, sellStatus: true } },
      instructors: { orderBy: { position: "asc" }, select: { membership: NAMED_MEMBER } },
      sections: {
        where: { archivedAt: null },
        orderBy: { position: "asc" },
        include: { lessons: { where: { archivedAt: null }, orderBy: { position: "asc" } } },
      },
      cohorts: {
        // One whose last day to join has passed stays on the page, without a button, until it starts.
        where: { status: "OPEN", startsAt: { gt: new Date() } },
        orderBy: { startsAt: "asc" },
        include: { prices: { where: { active: true, currency: "INR", region: null } } },
      },
      product: {
        include: {
          category: true,
          prices: { where: OWN_LIST_PRICE, include: { periods: true } },
          thumbnailAsset: PICTURE_SELECT.thumbnailAsset,
        },
      },
    },
  });
  if (!course) return null;
  const item = { ...course, visibility: course.product.visibility };
  const mayOpen =
    course.product.status === "PUBLISHED"
      ? await canOpenItem("COURSE", item)
      : await canPreviewItem(course.organizationId);
  return mayOpen ? item : null;
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenantSlug: string; courseSlug: string }>;
}): Promise<Metadata> {
  const { tenantSlug, courseSlug } = await params;
  const course = await loadCourse(tenantSlug, courseSlug);
  if (!course) return {};
  const { title, summary, status } = course.product;
  // A preview is for the studio and staff only, so its link has nothing to show to others.
  if (status !== "PUBLISHED" || !isPublicItem(course)) return unsharedMetadata(title);
  return shareMetadata({
    title,
    description: summary || markdownToText(course.description ?? ""),
    path: `/courses/${tenantSlug}/${courseSlug}`,
  });
}

const LESSON_ICON = { VIDEO: Play, QUIZ: HelpCircle } as const;

export default async function CourseDetailPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; courseSlug: string }>;
}) {
  const { tenantSlug, courseSlug } = await params;
  const course = await loadCourse(tenantSlug, courseSlug);
  if (!course) notFound();

  const preview = course.product.status !== "PUBLISHED";
  const [instructorNames, reviews] = await Promise.all([
    publicInstructorNames(course),
    loadProductReviews(course),
  ]);
  // The course's own price buys self-paced access; without that, only the cohorts are for sale.
  const price: PriceDisplay = course.selfPacedEnabled
    ? priceDisplay(course.product.prices[0] ?? null)
    : { label: "Taught in cohorts", isFree: false };
  const description = course.description;
  const picture = pictureOf(course.product);
  // The same rule as the page of a preview lesson. A private course has no visitors to open one.
  const lessonsOpen = preview || isPublicItem(course);
  const lessonCount = course.sections.reduce((n, s) => n + s.lessons.length, 0);

  const now = new Date();
  const seats = await seatsLeft(course.cohorts);
  const isFull = (c: (typeof course.cohorts)[number]) => seats.get(c.id) === 0;
  const isClosed = (c: (typeof course.cohorts)[number]) =>
    cohortSaleBlocker({ ...c, now }) !== null;
  const lastDayToJoin = (c: (typeof course.cohorts)[number]) =>
    new Date(Math.min(c.enrollmentClosesAt?.getTime() ?? Infinity, c.startsAt.getTime() - 1));
  const refundLine = (c: (typeof course.cohorts)[number]) => {
    const until = seatRefundableUntil({ ...c, refundWindowDays: course.refundWindowDays }, now);
    return until
      ? `Bought today, a seat is refundable until ${formatIstDateTime(until)}, as long as you have completed no more than 30% of the lessons. Never once the cohort has started, unless we cancel it.`
      : "A seat is not refundable, unless we cancel or move the cohort.";
  };
  const canNotify = !preview && isPublicItem(course);
  const sellsSelfPaced = course.selfPacedEnabled && course.product.prices.length > 0;
  // A full cohort has a button of its own. This is for a course with nothing to get at all.
  const nothingYet = !sellsSelfPaced && !course.cohorts.some((c) => c.prices.length > 0 && !isClosed(c));

  const studioUrl = `${env.NEXT_PUBLIC_APP_URL}/c/${course.organization.slug}`;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-12">
      {preview ? (
        <div role="note" className="mb-8 rounded-2xl border border-border bg-muted px-5 py-4 text-sm">
          <strong>Preview.</strong> This is the page as a buyer will see it. The course is not on sale, so
          nothing can be bought here, and only the studio and our team can open this page.
        </div>
      ) : null}
      {!preview && isPublicItem(course) ? (
        <JsonLd
          data={courseJsonLd({
            title: course.product.title,
            description: shortText(
              course.product.summary || markdownToText(description ?? "") || course.product.title,
              500,
            ),
            url: `${env.NEXT_PUBLIC_APP_URL}/courses/${tenantSlug}/${courseSlug}`,
            studio: { name: course.organization.displayName, url: studioUrl },
            estimatedMinutes: course.estimatedMinutes,
            selfPacedPrice: course.selfPacedEnabled ? (course.product.prices[0] ?? null) : null,
            cohorts: course.cohorts.filter((c) => !isClosed(c)).map((c) => ({
              name: c.name,
              startsAt: c.startsAt,
              price: c.prices[0] ?? null,
              full: isFull(c),
            })),
            rating: reviews.rating,
          })}
        />
      ) : null}
      <div className="grid gap-10 lg:grid-cols-[1fr_340px]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="primary">{course.level.toLowerCase()}</Pill>
            {course.product.category ? (
              <Pill tone="neutral">{course.product.category.name}</Pill>
            ) : null}
            {course.liveEnabled ? <Pill tone="info">Live cohorts</Pill> : null}
          </div>
          <h1 className="mt-4 font-display text-3xl font-medium tracking-tight sm:text-4xl">
            {course.product.title}
          </h1>
          {course.product.summary ? (
            <p className="mt-2 text-lg text-muted-foreground">
              {course.product.summary}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>
              By{" "}
              <Link
                href={`/c/${course.organization.slug}`}
                className="font-semibold text-foreground hover:underline"
              >
                {course.organization.displayName}
              </Link>
            </span>
            {instructorNames.length > 0 ? (
              <>
                <span aria-hidden>·</span>
                <span>Taught by {joinNames(instructorNames)}</span>
              </>
            ) : null}
            <span aria-hidden>·</span>
            <span>{lessonCount} lessons</span>
            {course.estimatedMinutes ? (
              <>
                <span aria-hidden>·</span>
                <span>~{Math.round((course.estimatedMinutes / 60) * 10) / 10}h</span>
              </>
            ) : null}
          </div>

          {description ? (
            <FormattedText text={description} className="mt-6 leading-relaxed text-foreground/90" />
          ) : null}

          {course.outcomes.length > 0 ? (
            <>
              <h2 className="mt-10 font-display text-2xl font-medium tracking-tight">
                What you&apos;ll be able to do
              </h2>
              <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
                {course.outcomes.map((o) => (
                  <li key={o} className="flex items-start gap-2.5 text-sm">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                    <span>{o}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <h2 className="mt-10 font-display text-2xl font-medium tracking-tight">
            Curriculum
          </h2>
          <div className="mt-4 space-y-3">
            {course.sections.map((section) => (
              <div
                key={section.id}
                className="overflow-hidden rounded-2xl border border-border bg-card"
              >
                <div className="border-b border-border px-5 py-3 text-sm font-extrabold">
                  {section.title}
                </div>
                <div className="divide-y divide-border/60">
                  {section.lessons.map((lesson) => {
                    const Icon =
                      LESSON_ICON[lesson.type as keyof typeof LESSON_ICON] ??
                      FileText;
                    return (
                      <div
                        key={lesson.id}
                        className="flex items-center justify-between px-5 py-2.5 text-sm text-muted-foreground"
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className="size-4 shrink-0 text-muted-foreground/70" />
                          {lessonsOpen && opensAsPreview(lesson) ? (
                            <Link
                              href={`/courses/${tenantSlug}/${courseSlug}/lessons/${lesson.id}`}
                              className="font-semibold text-foreground underline underline-offset-4"
                            >
                              {lesson.title}
                            </Link>
                          ) : (
                            lesson.title
                          )}
                        </span>
                        <span className="flex items-center gap-2">
                          {lessonsOpen && opensAsPreview(lesson) ? (
                            <Pill tone="success" className="px-2 py-0.5 text-[10px]">
                              free preview
                            </Pill>
                          ) : null}
                          {lesson.durationSec
                            ? `${Math.round(lesson.durationSec / 60)}m`
                            : ""}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <ProductReviews loaded={reviews} studio={course.organization.displayName} />
        </div>

        <aside>
          <OwnedProvider productId={course.id}>
          {/* Off sale, every button in here is off. */}
          <fieldset disabled={preview} className="sticky top-20 min-w-0 space-y-4">
            <div className="overflow-hidden rounded-2xl border border-border bg-card">
              <GradientThumb
                keyer={course.product.slug}
                picture={picture}
                className={picture ? "aspect-video" : "h-24"}
              />
              <div className="space-y-4 p-5">
                <div className="flex items-baseline gap-2">
                  <span
                    className={cn(
                      "text-3xl font-extrabold tracking-tight",
                      price.isFree && "text-success-subtle-foreground",
                    )}
                  >
                    {price.label}
                  </span>
                  {price.compareLabel ? (
                    <s className="font-semibold text-muted-foreground">
                      {price.compareLabel}
                    </s>
                  ) : null}
                </div>
                {price.compareLabel ? (
                  <p className="text-xs text-muted-foreground">
                    {PRIOR_PRICE_NOTE} this one: {price.compareLabel}
                  </p>
                ) : null}
                {canNotify && nothingYet ? <NotifyMe productId={course.id} /> : null}
                <UnlessOwned go="Go to the course">
                  {sellsSelfPaced ? (
                    price.isFree ? (
                      <EnrolFreeButton item={{ courseId: course.id }} />
                    ) : (
                      <AddToCartButton
                        itemType="COURSE"
                        courseId={course.id}
                        label="Add to cart"
                      />
                    )
                  ) : null}
                </UnlessOwned>
                <p className="text-xs text-muted-foreground">
                  {price.isFree
                    ? "Nothing to pay, and no payment details needed."
                    : course.refundWindowDays > 0
                    ? `Refundable for ${course.refundWindowDays} days after purchase, until you have completed more than 30% of the course.`
                    : "Not refundable."}
                  {course.certificateEnabled ? " Certificate on completion." : ""}{" "}
                  <Link href="/refund-policy" className="underline underline-offset-4">
                    Refund policy
                  </Link>
                </p>
              </div>
            </div>

            {course.cohorts.length > 0 ? (
              <div className="rounded-2xl border border-border bg-card p-5">
                <div className="text-sm font-extrabold">
                  Upcoming live cohorts
                </div>
                <div className="mt-3 space-y-4">
                  {course.cohorts.map((cohort) => {
                    const seatPrice = cohort.prices[0];
                    const left = seats.get(cohort.id);
                    return (
                      <div
                        key={cohort.id}
                        className="space-y-2 border-t border-border pt-4 first:border-0 first:pt-0"
                      >
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <div>
                            <div className="font-bold">{cohort.name}</div>
                            <div className="text-xs text-muted-foreground">
                              Starts{" "}
                              {formatIstDate(cohort.startsAt)}
                              {left !== undefined && !isClosed(cohort)
                                ? ` · ${left} seats left`
                                : ""}
                            </div>
                            {!isClosed(cohort) ? (
                              <div className="text-xs text-muted-foreground">
                                Join until {formatIstDate(lastDayToJoin(cohort))}
                              </div>
                            ) : null}
                          </div>
                          <span className="font-extrabold">
                            {seatPrice
                              ? priceDisplay(seatPrice).label
                              : "—"}
                          </span>
                        </div>
                        <UnlessOwned cohortId={cohort.id} go="Go to the course" size="sm">
                          {isClosed(cohort) ? (
                            <p className="text-sm font-semibold">Enrolment has closed.</p>
                          ) : canNotify && seatPrice && isFull(cohort) ? (
                            <NotifyMe productId={course.id} cohortId={cohort.id} />
                          ) : seatPrice && priceDisplay(seatPrice).isFree ? (
                            <EnrolFreeButton item={{ cohortId: cohort.id }} size="sm" />
                          ) : (
                            <AddToCartButton
                              itemType="COHORT_SEAT"
                              cohortId={cohort.id}
                              label="Reserve seat"
                              variant="outline"
                              size="sm"
                            />
                          )}
                          {seatPrice && !isClosed(cohort) && !priceDisplay(seatPrice).isFree ? (
                            <p className="text-xs text-muted-foreground">{refundLine(cohort)}</p>
                          ) : null}
                        </UnlessOwned>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </fieldset>
          </OwnedProvider>
        </aside>
      </div>
    </div>
  );
}
