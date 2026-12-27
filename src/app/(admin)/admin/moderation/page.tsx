import Link from "next/link";

import { Pill } from "@/components/shared";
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
import { db } from "@/lib/db";
import { licencesFacingMoreReviews } from "@/lib/enterprise/project-licences";
import { formatIstDate } from "@/lib/ist";
import { includedReviewsText } from "@/lib/learning/project-content";
import { formatMoney } from "@/lib/money";

import { CourseReviewButtons } from "./course-review-buttons";
import { ProjectReviewButtons } from "./project-review-buttons";

export const metadata = { title: "Catalog moderation" };

export default async function ModerationPage() {
  await requirePlatformAdmin();
  const [courses, projects] = await Promise.all([
    db.course.findMany({
      where: { status: "IN_REVIEW" },
      orderBy: { updatedAt: "asc" },
      include: {
        organization: { select: { displayName: true, slug: true } },
        _count: { select: { lessons: { where: { archivedAt: null } } } },
        prices: { where: { active: true, currency: "INR", cohortId: null } },
      },
    }),
    db.project.findMany({
      where: { status: "IN_REVIEW" },
      orderBy: { updatedAt: "asc" },
      include: {
        organization: { select: { displayName: true, slug: true } },
        milestones: {
          orderBy: { position: "asc" },
          include: { deliverables: { orderBy: { position: "asc" } } },
        },
        rubric: {
          include: {
            criteria: {
              orderBy: { position: "asc" },
              include: { levels: { orderBy: { position: "asc" } } },
            },
          },
        },
        prices: { where: { active: true, currency: "INR" }, orderBy: { amountMinor: "asc" } },
      },
    }),
  ]);
  const raisedFor = new Map(
    await Promise.all(
      projects.map(async (p) => [p.id, await licencesFacingMoreReviews(p)] as const),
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
                      <div className="font-medium">{c.title}</div>
                      <Pill tone="primary">{c.level.toLowerCase()}</Pill>
                    </TableCell>
                    <TableCell>
                      <div>{c.organization.displayName}</div>
                      <div className="text-xs text-muted-foreground">/c/{c.organization.slug}</div>
                    </TableCell>
                    <TableCell>{c._count.lessons}</TableCell>
                    <TableCell>
                      {c.prices[0]
                        ? `₹${(Number(c.prices[0].amountMinor) / 100).toLocaleString("en-IN")}`
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <CourseReviewButtons courseId={c.id} />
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
        {projects.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing awaiting review.</p>
        ) : (
          <div className="space-y-4">
            {projects.map((p) => {
              const steps = p.milestones.filter((m) => m.version === p.stepsVersion);
              const licences = raisedFor.get(p.id) ?? [];
              return (
                <article key={p.id} className="space-y-4 rounded-2xl border border-border p-5 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-extrabold">{p.title}</h3>
                      <p className="text-muted-foreground">
                        {p.organization.displayName} · /c/{p.organization.slug}
                      </p>
                      <Pill tone="distinction">{p.tier.toLowerCase()}</Pill>
                    </div>
                    <ProjectReviewButtons
                      projectId={p.id}
                      seen={{
                        stepsVersion: p.stepsVersion,
                        rubricId: p.rubricId,
                        includedReviews: p.includedReviews,
                        updatedAt: p.updatedAt,
                        licenceIds: licences.map((l) => l.id),
                      }}
                    />
                  </div>
                  {licences.length > 0 ? (
                    <div role="note" className="rounded-xl border border-destructive p-3">
                      <p className="font-semibold">
                        This raises the mentor reviews from {p.approvedReviews} to{" "}
                        {p.includedReviews}. These licences are already priced, and every new project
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
                  <p>{p.summary}</p>
                  <p className="text-muted-foreground">
                    Price:{" "}
                    {p.prices.length === 0
                      ? "none"
                      : p.prices
                          .map(
                            (price) =>
                              `${formatMoney(price.amountMinor)}${price.mentorLevel ? ` (${price.mentorLevel.toLowerCase()} mentor)` : ""}`,
                          )
                          .join(", ")}
                    . {includedReviewsText(p.includedReviews)}
                  </p>
                  <details>
                    <summary className="cursor-pointer font-semibold">The brief</summary>
                    <p className="mt-2 whitespace-pre-line">{p.brief}</p>
                  </details>
                  <div>
                    <h4 className="font-semibold">Steps</h4>
                    <ol className="mt-1 list-decimal space-y-2 pl-5">
                      {steps.map((m) => (
                        <li key={m.id}>
                          {m.title} ({m.isReviewCheckpoint ? "a mentor reviews it" : "self-check"})
                          {m.description ? (
                            <p className="whitespace-pre-line text-muted-foreground">
                              {m.description}
                            </p>
                          ) : null}
                          {m.deliverables.length > 0 ? (
                            <p className="text-muted-foreground">
                              To hand in: {m.deliverables.map((d) => d.label).join(", ")}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div>
                    <h4 className="font-semibold">Marking guide</h4>
                    <div className="mt-1">
                      <MarkingGuide criteria={p.rubric.criteria} />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
