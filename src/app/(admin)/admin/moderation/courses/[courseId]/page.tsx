import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { LessonArticle, LessonEmbed, LessonFiles, LessonVideo } from "@/components/learning/lesson-body";
import { Pill } from "@/components/shared";
import { DecisionNote } from "@/components/studio/decision-note";
import type { LessonType } from "@/generated/prisma/enums";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { lessonFileLinks } from "@/lib/learning/lesson-files";
import { lastDecision } from "@/lib/moderation";
import { parseUuidParam } from "@/lib/route-params";
import { cn } from "@/lib/utils";
import { parseRevision, revisionKey } from "@/lib/validation/moderation";
import { lessonPlayback } from "@/lib/video/playback";

import { TakeOfflineDialog } from "../../take-offline-dialog";
import { ChangedSince } from "./changed-since";
import { CourseReviewButtons } from "./course-review-buttons";

export const metadata = { title: "Read a course" };

const TYPE: Record<LessonType, string> = {
  VIDEO: "video",
  ARTICLE: "article",
  QUIZ: "quiz",
  ASSIGNMENT: "assignment",
  CODE_LAB: "code lab",
  RESOURCE: "files",
  EMBED: "page from another site",
};

/**
 * A whole course for staff, every lesson of it, before they approve it and at any time after. Changes nothing.
 *
 * A review is about one revision of the course, kept in the address as `since`. Opening another lesson keeps it, so what the
 * studio changes meanwhile is shown and the approval refused, until staff say that they looked again or start over.
 */
export default async function CourseForStaffPage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ lesson?: string | string[]; since?: string | string[] }>;
}) {
  const { user } = await requirePlatformAdmin();
  const courseId = parseUuidParam((await params).courseId);
  const { lesson: wanted, since } = await searchParams;
  // The change first: one made while the page loads is then newer than what an approval names, and refuses it.
  const change = await db.contentChange.findFirst({
    where: { courseId, seenAt: null },
    select: { lastChangedAt: true },
  });
  const course = await db.course.findUnique({
    where: { id: courseId },
    include: {
      product: true,
      organization: { select: { displayName: true, slug: true } },
      sections: {
        where: { archivedAt: null },
        orderBy: { position: "asc" },
        include: {
          lessons: {
            where: { archivedAt: null },
            orderBy: { position: "asc" },
            select: { id: true, title: true, type: true, isFreePreview: true },
          },
        },
      },
    },
  });
  if (!course) notFound();
  const decision = await lastDecision({ courseId }, course.product.publishedAt);
  const lessons = course.sections.flatMap((s) => s.lessons);
  const at = Math.max(0, lessons.findIndex((l) => l.id === wanted));
  const next = lessons[at + 1];
  const path = `/admin/moderation/courses/${courseId}`;
  const inReview = course.product.status === "IN_REVIEW";
  const current = { updatedAt: course.product.updatedAt, changedAt: change?.lastChangedAt ?? null };
  const started = inReview ? parseRevision(since) : null;
  const href = (id: string | undefined, revision = started) => {
    const query = new URLSearchParams();
    if (id) query.set("lesson", id);
    if (revision) query.set("since", revisionKey(revision));
    return `${path}?${query}`;
  };
  // In the address from the first page on, so that reloading it does not start over unnoticed.
  if (inReview && !started) redirect(href(lessons[at]?.id, current));
  const changed = started !== null && revisionKey(started) !== revisionKey(current);

  return (
    <div className="space-y-6">
      <Link
        href="/admin/moderation"
        className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" />
        Catalog moderation
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">{course.product.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {course.organization.displayName} · {course.product.status.toLowerCase().replace("_", " ")} ·{" "}
            <Link
              href={`/courses/${course.organization.slug}/${course.product.slug}`}
              target="_blank"
              className="underline underline-offset-4"
            >
              See the page as a buyer
            </Link>
          </p>
        </div>
        {started ? (
          <CourseReviewButtons courseId={courseId} seen={started} changed={changed} />
        ) : course.product.status === "PUBLISHED" ? (
          <TakeOfflineDialog itemType="COURSE" itemId={courseId} title={course.product.title} />
        ) : null}
      </div>

      {started && changed ? (
        <ChangedSince
          courseId={courseId}
          started={started}
          current={current}
          lookedAgain={href(lessons[at]?.id, current)}
          startOver={path}
        />
      ) : null}

      <DecisionNote decision={decision} />

      {lessons.length === 0 ? (
        <p className="text-sm text-muted-foreground">This course has no lessons.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[300px_1fr] lg:items-start">
          <nav aria-label="Lessons" className="space-y-4 rounded-2xl border border-border bg-card p-4">
            {course.sections.map((section) => (
              <div key={section.id}>
                <p className="text-xs font-extrabold text-muted-foreground uppercase">{section.title}</p>
                {section.description ? (
                  <p className="text-xs text-muted-foreground">{section.description}</p>
                ) : null}
                <ul className="mt-1 space-y-0.5">
                  {section.lessons.map((l) => (
                    <li key={l.id}>
                      <Link
                        href={href(l.id)}
                        aria-current={l.id === lessons[at]!.id ? "page" : undefined}
                        className={cn(
                          "block rounded-lg px-2.5 py-2 text-sm font-semibold hover:bg-muted",
                          l.id === lessons[at]!.id && "bg-primary-subtle text-primary-subtle-foreground",
                        )}
                      >
                        {l.title}{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          {TYPE[l.type]}
                          {l.isFreePreview ? ", free preview" : ""}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <div className="min-w-0 space-y-4">
            <LessonForStaff id={lessons[at]!.id} viewer={user} />
            {next ? (
              <Link href={href(next.id)} className="text-sm font-semibold underline underline-offset-4">
                Next lesson: {next.title}
              </Link>
            ) : (
              <p className="text-sm text-muted-foreground">This is the last lesson.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** One lesson with everything in it, the right answers of a quiz too. The page has checked who is reading. */
async function LessonForStaff({
  id,
  viewer,
}: {
  id: string;
  viewer: { id: string; role?: string | null };
}) {
  const lesson = await db.lesson.findUniqueOrThrow({
    where: { id },
    include: {
      assignment: true,
      quiz: {
        include: {
          questions: {
            orderBy: { position: "asc" },
            include: { options: { orderBy: { position: "asc" } } },
          },
        },
      },
    },
  });
  const { type, body, quiz, assignment } = lesson;
  return (
    <article className="space-y-4">
      <div>
        <Pill tone="primary">{TYPE[type]}</Pill>
        <h2 className="mt-2 font-display text-xl font-medium">{lesson.title}</h2>
      </div>
      {type === "ARTICLE" ? <LessonArticle body={body} topHeading={3} /> : null}
      {type === "VIDEO" ? (
        <LessonVideo
          // Another video starts anew; new addresses for the same one don't.
          key={`${id}:${lesson.videoAssetId}`}
          lessonId={id}
          playback={await lessonPlayback(viewer, id)}
        />
      ) : null}
      {type === "RESOURCE" ? <LessonFiles files={await lessonFileLinks(id)} /> : null}
      {type === "EMBED" ? (
        <>
          <LessonEmbed title={lesson.title} body={body} />
          <p className="text-sm break-all text-muted-foreground">Address: {body || "none"}</p>
        </>
      ) : null}
      {type === "CODE_LAB" ? (
        <p className="text-sm text-muted-foreground">
          Students see that code labs aren&apos;t available yet.
        </p>
      ) : null}
      {type === "ASSIGNMENT" ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-sm">
          <h3 className="font-extrabold">{assignment?.title ?? "No assignment yet."}</h3>
          <p className="mt-2 whitespace-pre-line">{assignment?.instructions || "No instructions yet."}</p>
        </div>
      ) : null}
      {type === "QUIZ" ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-sm">
          <h3 className="font-extrabold">{quiz?.title ?? "No quiz yet."}</h3>
          <ol className="mt-3 list-decimal space-y-4 pl-5">
            {(quiz?.questions ?? []).map((q) => (
              <li key={q.id}>
                <p className="whitespace-pre-line">{q.prompt}</p>
                {q.options.length > 0 ? (
                  <ul className="mt-1 list-disc pl-5">
                    {q.options.map((o) => (
                      <li key={o.id}>
                        {o.label}
                        {o.isCorrect ? <strong> (right)</strong> : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1">Right answer: {q.correctText || "none"}</p>
                )}
                {q.explanation ? <p className="mt-1 text-muted-foreground">{q.explanation}</p> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </article>
  );
}
