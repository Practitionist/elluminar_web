import Link from "next/link";

import { GradientThumb, Pill } from "@/components/shared";
import { MarkingGuide } from "@/components/shared/marking-guide";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
import { db } from "@/lib/db";
import { licencesFacingMoreReviews } from "@/lib/enterprise/project-licences";
import { formatIstDate } from "@/lib/ist";
import { includedReviewsText, versionChanges } from "@/lib/learning/project-content";
import { VERSION_CONTENT } from "@/lib/learning/project-versions";
import { formatMoney } from "@/lib/money";
import { PICTURE_SELECT, pictureOf } from "@/lib/ui/picture";

import { ChangesList } from "./changes-list";
import { OnSaleSearch } from "./on-sale-search";
import { ProjectReviewButtons } from "./project-review-buttons";

export const metadata = { title: "Catalog moderation" };

export default async function ModerationPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePlatformAdmin();
  const { q } = await searchParams;
  const [courses, versions] = await Promise.all([
    db.course.findMany({
      where: { product: { status: "IN_REVIEW" } },
      orderBy: { product: { updatedAt: "asc" } },
      include: {
        organization: { select: { displayName: true, slug: true } },
        _count: { select: { lessons: { where: { archivedAt: null } } } },
        product: { include: { prices: { where: OWN_LIST_PRICE } } },
      },
    }),
    db.projectVersion.findMany({
      where: { submittedAt: { not: null }, approvedAt: null },
      orderBy: { submittedAt: "asc" },
      include: {
        ...VERSION_CONTENT,
        project: {
          include: {
            organization: { select: { displayName: true, slug: true } },
            product: {
              include: {
                publishedVersion: { include: VERSION_CONTENT },
                prices: { where: OWN_LIST_PRICE, orderBy: { amountMinor: "asc" } },
                thumbnailAsset: PICTURE_SELECT.thumbnailAsset,
              },
            },
          },
        },
      },
    }),
  ]);
  const raisedFor = new Map(
    await Promise.all(
      versions.map(async ({ project, ...v }) => {
        const licences = await licencesFacingMoreReviews({
          id: project.id,
          includedReviews: v.includedReviews,
          approvedReviews: project.product.publishedVersion?.includedReviews ?? null,
        });
        return [v.id, licences] as const;
      }),
    ),
  );

  return (
    <div className="space-y-8">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Catalog moderation
      </h1>
      <p className="-mt-6 text-sm text-muted-foreground">
        What we refuse and take down, and how fast, is in the{" "}
        <Link href="/content-removal" className="underline underline-offset-4">
          content removal rule
        </Link>
        .
      </p>

      <section>
        <h2 className="mb-3 text-base font-extrabold">Courses</h2>
        {courses.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing awaiting review.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                    Course
                  </TableHead>
                  <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                    Studio
                  </TableHead>
                  <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                    Lessons
                  </TableHead>
                  <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                    Price
                  </TableHead>
                  <TableHead className="text-right text-xs font-bold uppercase text-muted-foreground">
                    Decision
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {courses.map((c) => (
                  <TableRow key={c.id} className="border-t border-border">
                    <TableCell>
                      <div className="font-medium">{c.product.title}</div>
                      <Pill tone="primary">{c.level.toLowerCase()}</Pill>
                    </TableCell>
                    <TableCell>
                      <div>{c.organization.displayName}</div>
                      <div className="text-xs text-muted-foreground">/c/{c.organization.slug}</div>
                    </TableCell>
                    <TableCell>{c._count.lessons}</TableCell>
                    <TableCell>
                      {c.product.prices[0]
                        ? `₹${(Number(c.product.prices[0].amountMinor) / 100).toLocaleString("en-IN")}`
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Link
                        href={`/admin/moderation/courses/${c.id}`}
                        className="font-semibold underline underline-offset-4"
                      >
                        Read it and decide
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-base font-extrabold">Projects</h2>
        {versions.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing awaiting review.</p>
        ) : (
          <div className="space-y-4">
            {versions.map(({ project: p, ...v }) => {
              const before = p.product.publishedVersion;
              const changes = before ? versionChanges(before, v) : [];
              const licences = raisedFor.get(v.id) ?? [];
              const picture = pictureOf(p.product);
              return (
                <article key={v.id} className="space-y-4 rounded-2xl border border-border p-5 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-extrabold">{p.product.title}</h3>
                      <p className="text-muted-foreground">
                        {p.organization.displayName} · /c/{p.organization.slug}
                      </p>
                      <Pill tone="distinction">{p.tier.toLowerCase()}</Pill>
                    </div>
                    <ProjectReviewButtons
                      projectId={p.id}
                      seen={{
                        versionId: v.id,
                        versionUpdatedAt: v.updatedAt,
                        updatedAt: p.product.updatedAt,
                        licenceIds: licences.map((l) => l.id),
                      }}
                    />
                  </div>
                  {before ? (
                    <div>
                      <p>
                        Version {v.number}.{" "}
                        {p.product.status === "PUBLISHED"
                          ? `Version ${before.number} stays on sale until you publish this one.`
                          : "The project is off sale now."}{" "}
                        {changes.length > 0
                          ? `Changed since version ${before.number}:`
                          : `Nothing has changed since version ${before.number}.`}
                      </p>
                      {changes.length > 0 ? (
                        <ul className="mt-1 list-disc pl-5">
                          {changes.map((change) => (
                            <li key={change}>{change}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : null}
                  {licences.length > 0 ? (
                    <div role="note" className="rounded-xl border border-destructive p-3">
                      <p className="font-semibold">
                        This raises the mentor reviews from {before?.includedReviews} to{" "}
                        {v.includedReviews}. These licences are already priced, and every new project
                        started under them will cost more in mentor fees:
                      </p>
                      <ul className="mt-1 list-disc pl-5">
                        {licences.map((l) => (
                          <li key={l.id}>
                            {l.organization.displayName}: {l.program?.title}, {l.seats} seats, until{" "}
                            {formatIstDate(l.endsAt)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {picture ? (
                    <div>
                      <GradientThumb
                        keyer={p.product.slug}
                        picture={picture}
                        variant="dark"
                        className="aspect-video max-w-xs rounded-xl"
                      />
                      <p className="mt-1 text-muted-foreground">Described as: {picture.alt}</p>
                    </div>
                  ) : null}
                  <p>{p.product.summary}</p>
                  <p className="text-muted-foreground">
                    Price:{" "}
                    {p.product.prices.length === 0
                      ? "none"
                      : p.product.prices
                          .map(
                            (price) =>
                              `${formatMoney(price.amountMinor)}${price.mentorLevel ? ` (${price.mentorLevel.toLowerCase()} mentor)` : ""}`,
                          )
                          .join(", ")}
                    . {includedReviewsText(v.includedReviews)}
                  </p>
                  <details>
                    <summary className="cursor-pointer font-semibold">The brief</summary>
                    <p className="mt-2 whitespace-pre-line">{v.brief}</p>
                  </details>
                  <div>
                    <h4 className="font-semibold">Steps</h4>
                    <ol className="mt-1 list-decimal space-y-2 pl-5">
                      {v.steps.map((m) => (
                        <li key={m.id}>
                          {m.title} ({m.isReviewCheckpoint ? "a mentor reviews it" : "self-check"})
                          {m.description ? (
                            <p className="whitespace-pre-line text-muted-foreground">
                              {m.description}
                            </p>
                          ) : null}
                          {m.deliverables.length > 0 ? (
                            <p className="text-muted-foreground">
                              To hand in: {m.deliverables.join(", ")}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div>
                    <h4 className="font-semibold">Marking guide</h4>
                    <div className="mt-1">
                      <MarkingGuide criteria={v.rubric.criteria} />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ChangesList />
      <OnSaleSearch q={typeof q === "string" ? q : ""} />
    </div>
  );
}
