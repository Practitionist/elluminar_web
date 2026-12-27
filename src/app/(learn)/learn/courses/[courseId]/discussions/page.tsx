import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { Pill } from "@/components/shared";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { requireUser } from "@/lib/auth/session";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { teachesCourse } from "@/lib/learning/course-news";
import { parseUuidParam } from "@/lib/route-params";

import { NewThreadForm } from "./new-thread-form";

export const metadata = { title: "Discussions" };

export default async function DiscussionsPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId: rawCourseId } = await params;
  const courseId = parseUuidParam(rawCourseId);
  const session = await requireUser(`/learn/courses/${courseId}/discussions`);

  // Threads are course content: same access resolution as the course player.
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { product: { select: { slug: true } }, organization: { select: { slug: true } } },
  });
  if (!course) notFound();
  // Staff read it to decide what has to be removed, and its teachers to answer, without joining the course.
  const staff = isPlatformAdmin(session.user.role);
  const { access } = await resolveCourseAccess(session.user.id, courseId);
  if (!access && !staff && !(await teachesCourse(session.user.id, courseId)))
    redirect(`/courses/${course.organization.slug}/${course.product.slug}`);

  const threads = await db.discussionThread.findMany({
    where: { courseId, status: { not: "REMOVED" } },
    orderBy: [{ pinned: "desc" }, { lastActivityAt: "desc" }],
    take: 50,
    include: { author: { select: { name: true } } },
  });

  return (
    <div className="space-y-6">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div>
          <Link
            href={`/learn/courses/${courseId}`}
            className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
            Back to course
          </Link>
          <h1 className="mt-1 font-display text-2xl font-medium tracking-tight sm:text-3xl">
            Discussions
          </h1>
        </div>

        {access ? <NewThreadForm courseId={courseId} /> : null}

        <div className="space-y-2">
          {threads.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
              No questions yet — ask the first one.
            </div>
          ) : (
            threads.map((t) => (
              <Link
                key={t.id}
                href={`/learn/courses/${courseId}/discussions/${t.id}`}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 transition-all hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {t.pinned && <Pill tone="distinction">pinned</Pill>}
                    {t.status === "RESOLVED" && <Pill tone="success">resolved</Pill>}
                    <span className="truncate text-sm font-extrabold">{t.title}</span>
                  </div>
                  <p className="mt-0.5 text-xs font-semibold text-muted-foreground">
                    {t.author.name} ·{" "}
                    {formatIstDate(t.lastActivityAt)}
                  </p>
                </div>
                <span className="shrink-0 text-xs font-bold text-muted-foreground">
                  {t.replyCount} replies
                </span>
              </Link>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
