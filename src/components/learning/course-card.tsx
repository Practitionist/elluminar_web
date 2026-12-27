import Link from "next/link";

import { Pill } from "@/components/shared";
import type { listMyCourses } from "@/lib/learning/my-courses";

/** One of the person's courses, on the dashboard and on "My courses". One that ended does not open. */
export function CourseCard({ item }: { item: Awaited<ReturnType<typeof listMyCourses>>[number] }) {
  const { enrollment: e, live } = item;
  const { course } = e;
  const href = live
    ? `/learn/courses/${e.courseId}`
    : course.product.status === "PUBLISHED"
      ? `/courses/${course.organization.slug}/${course.product.slug}`
      : null;
  const body = (
    <>
      <div className="flex items-center gap-2">
        <Pill tone="primary" className="px-2 py-0.5 text-[10px]">
          Course
        </Pill>
        {e.completedAt ? (
          <Pill tone="success" className="px-2 py-0.5 text-[10px]">
            completed
          </Pill>
        ) : null}
        {live ? null : (
          <Pill tone="neutral" className="px-2 py-0.5 text-[10px]">
            access ended
          </Pill>
        )}
      </div>
      <div className="mt-2 line-clamp-2 text-sm font-extrabold transition-colors group-hover:text-primary">
        {course.product.title}
      </div>
      <div className="text-xs font-semibold text-muted-foreground">
        {course.organization.displayName}
        {e.cohort ? ` · ${e.cohort.name}${e.cohort.status === "CANCELLED" ? " (cancelled)" : ""}` : ""}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
          <span
            className="block h-2 rounded-full bg-success"
            style={{ width: `${Math.round(e.progressBps / 100)}%` }}
          />
        </span>
        <span className="text-xs font-extrabold tabular-nums">{Math.round(e.progressBps / 100)}%</span>
      </div>
    </>
  );
  const card = "group rounded-2xl border border-border bg-card p-4";
  return href ? (
    <Link href={href} className={`${card} transition-all hover:-translate-y-0.5 hover:shadow-md`}>
      {body}
    </Link>
  ) : (
    <div className={card}>{body}</div>
  );
}
