import type { Metadata } from "next";
import { CircleDot } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { AddToCartButton } from "@/components/catalog/add-to-cart-button";
import { NotifyMe } from "@/components/catalog/notify-me";
import { OwnedProvider, UnlessOwned } from "@/components/catalog/owned";
import { GradientThumb, Pill } from "@/components/shared";
import { ProductReviews } from "@/components/shared/product-reviews";
import { canOpenItem, isPublicItem } from "@/lib/catalog-visibility";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
import { isProjectComingSoon } from "@/lib/commerce/project-availability";
import { PROJECT_REFUND_TERMS } from "@/lib/commerce/refund-terms";
import { NAMED_MEMBER, publicAuthorName } from "@/lib/content-names";
import { db } from "@/lib/db";
import { includedReviewsText } from "@/lib/learning/project-content";
import { VERSION_CONTENT } from "@/lib/learning/project-versions";
import { loadProductReviews } from "@/lib/reviews/public";
import { shareMetadata, unsharedMetadata } from "@/lib/seo/share";
import { PICTURE_SELECT, pictureOf } from "@/lib/ui/picture";
import { priceDisplay } from "@/lib/ui/price";
import { cn } from "@/lib/utils";

/** The project, or null unless this visitor may open it. Shared by the page and its metadata. */
const loadProject = cache(async (tenantSlug: string, projectSlug: string) => {
  const project = await db.project.findFirst({
    where: { organization: { slug: tenantSlug }, product: { slug: projectSlug, status: "PUBLISHED" } },
    include: {
      organization: { select: { slug: true, displayName: true, status: true, sellStatus: true } },
      author: NAMED_MEMBER,
      product: {
        include: {
          publishedVersion: { include: VERSION_CONTENT },
          prices: { where: OWN_LIST_PRICE },
          thumbnailAsset: PICTURE_SELECT.thumbnailAsset,
        },
      },
    },
  });
  const version = project?.product.publishedVersion;
  if (!version) return null;
  const item = { ...project, visibility: project.product.visibility };
  return (await canOpenItem("PROJECT", item)) ? { project: item, version } : null;
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenantSlug: string; projectSlug: string }>;
}): Promise<Metadata> {
  const { tenantSlug, projectSlug } = await params;
  const loaded = await loadProject(tenantSlug, projectSlug);
  if (!loaded) return {};
  const { project } = loaded;
  const { title, summary } = project.product;
  if (!isPublicItem(project)) return unsharedMetadata(title);
  return shareMetadata({
    title,
    description: summary,
    path: `/projects/${tenantSlug}/${projectSlug}`,
  });
}

const LEVEL_LABELS: Record<string, string> = {
  ASSOCIATE: "Associate mentor",
  SENIOR: "Senior mentor",
  PRINCIPAL: "Principal mentor",
};

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; projectSlug: string }>;
}) {
  const { tenantSlug, projectSlug } = await params;
  const loaded = await loadProject(tenantSlug, projectSlug);
  if (!loaded) notFound();
  const { project, version } = loaded;

  const [authorName, reviews] = await Promise.all([publicAuthorName(project), loadProductReviews(project)]);
  const comingSoon = isProjectComingSoon(project);
  const basePrice = priceDisplay(
    project.product.prices.find((p) => p.mentorLevel === null) ?? null,
  );
  const levelPrices = comingSoon ? [] : project.product.prices.filter((p) => p.mentorLevel !== null);
  const { brief, steps } = version;
  const picture = pictureOf(project.product);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-12">
      <div className="grid gap-10 lg:grid-cols-[1fr_340px]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="distinction">{project.tier.toLowerCase()}</Pill>
            <Pill tone="neutral">
              {project.durationWeeksMin}–{project.durationWeeksMax} weeks
            </Pill>
            <Pill tone="neutral">
              ~{Math.round((project.mentorMinutesBudget / 60) * 10) / 10}h mentor time
            </Pill>
            {project.defenseRequired ? (
              <Pill tone="info">Live defense planned</Pill>
            ) : null}
            {project.partnerCompanyName ? (
              <Pill tone="primary">brief by {project.partnerCompanyName}</Pill>
            ) : null}
          </div>
          <h1 className="mt-4 font-display text-3xl font-medium tracking-tight sm:text-4xl">
            {project.product.title}
          </h1>
          <p className="mt-2 text-lg text-muted-foreground">{project.product.summary}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            By{" "}
            <Link
              href={`/c/${project.organization.slug}`}
              className="font-semibold text-foreground hover:underline"
            >
              {project.organization.displayName}
            </Link>
            {authorName ? <> · Written by {authorName}</> : null}
          </p>

          {project.techStack.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {project.techStack.map((t) => (
                <span
                  key={t}
                  className="rounded-md bg-muted px-2.5 py-1 font-mono text-xs font-semibold text-muted-foreground"
                >
                  {t}
                </span>
              ))}
            </div>
          ) : null}

          {brief ? (
            <>
              <h2 className="mt-10 font-display text-2xl font-medium tracking-tight">
                The brief
              </h2>
              <p className="mt-3 leading-7 whitespace-pre-line text-foreground/90">
                {brief}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Deliberately open-ended: you make and justify the tradeoffs. Your
                mentor scores the work against the rubric below.
              </p>
            </>
          ) : null}

          <h2 className="mt-10 font-display text-2xl font-medium tracking-tight">
            Steps &amp; mentor reviews
          </h2>
          <div className="mt-4 space-y-3">
            {steps.map((m, i) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4"
              >
                <span className="flex items-center gap-3 text-sm font-bold">
                  <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-xs font-extrabold text-primary-subtle-foreground">
                    {i + 1}
                  </span>
                  {m.title}
                </span>
                <span className="flex shrink-0 gap-2">
                  {m.expectedWeek ? (
                    <Pill tone="neutral" className="px-2 py-0.5 text-[10px]">
                      week {m.expectedWeek}
                    </Pill>
                  ) : null}
                  {m.isReviewCheckpoint ? (
                    <Pill tone="success" className="px-2 py-0.5 text-[10px]">
                      mentor review
                    </Pill>
                  ) : (
                    <Pill tone="neutral" className="px-2 py-0.5 text-[10px]">
                      self-check
                    </Pill>
                  )}
                </span>
              </div>
            ))}
          </div>

          <h2 className="mt-10 font-display text-2xl font-medium tracking-tight">
            How you&apos;re graded
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {version.rubric.criteria.map((c) => (
              <div
                key={c.id}
                className="rounded-2xl border border-border bg-card p-4"
              >
                <CircleDot className="size-4 text-primary" />
                <div className="mt-2 text-sm font-extrabold">{c.name}</div>
                <div className="text-xs font-semibold text-muted-foreground">
                  {c.weightBps / 100}% weight
                </div>
              </div>
            ))}
          </div>

          <ProductReviews loaded={reviews} studio={project.organization.displayName} />
        </div>

        <aside>
          <OwnedProvider productId={project.id}>
          <div className="sticky top-20 overflow-hidden rounded-2xl border border-border bg-card">
            <GradientThumb
              keyer={project.product.slug}
              picture={picture}
              variant="dark"
              className={picture ? "aspect-video" : "h-24"}
            />
            <div className="space-y-4 p-5">
              <div>
                <div
                  className={cn(
                    "text-3xl font-extrabold tracking-tight",
                    !comingSoon && basePrice.isFree && "text-success-subtle-foreground",
                  )}
                >
                  {comingSoon ? "Coming soon" : basePrice.label}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {includedReviewsText(version.includedReviews)}
                </p>
                {comingSoon ? (
                  <p className="mt-2 text-xs font-semibold text-foreground">
                    This project ends with a live defense call, which isn&apos;t
                    available yet. You can read the brief now and buy it once
                    defenses open.
                  </p>
                ) : null}
              </div>
              <UnlessOwned go="Go to the project">
                {comingSoon ? (
                  isPublicItem(project) ? <NotifyMe productId={project.id} /> : null
                ) : (
                  <AddToCartButton
                    itemType="PROJECT"
                    projectId={project.id}
                    label="Add to cart"
                  />
                )}
              </UnlessOwned>
              <UnlessOwned>
                {levelPrices.length > 0 ? (
                  <div className="space-y-2.5 border-t border-border pt-4">
                    <p className="text-xs font-bold text-muted-foreground">
                      Choose a more senior mentor:
                    </p>
                    {levelPrices.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="text-sm font-semibold">
                          {LEVEL_LABELS[p.mentorLevel!] ?? p.mentorLevel}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-extrabold">
                            {priceDisplay(p).label}
                          </span>
                          <AddToCartButton
                            itemType="PROJECT"
                            projectId={project.id}
                            mentorLevel={p.mentorLevel as never}
                            label="Add"
                            variant="outline"
                            size="sm"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </UnlessOwned>
              {comingSoon ? null : (
                <p className="text-xs text-muted-foreground">{PROJECT_REFUND_TERMS}</p>
              )}
            </div>
          </div>
          </OwnedProvider>
        </aside>
      </div>
    </div>
  );
}
