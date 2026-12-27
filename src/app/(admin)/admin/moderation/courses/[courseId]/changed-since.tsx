import Link from "next/link";

import { db } from "@/lib/db";
import type { Revision } from "@/lib/validation/moderation";

/**
 * What the studio changed since this review started, and the two ways on. A lesson or section is named when it, or
 * something in it, was saved later. Something deleted leaves no trace to name, so the list itself is always mentioned.
 */
export async function ChangedSince({
  courseId,
  started,
  current,
  lookedAgain,
  startOver,
}: {
  courseId: string;
  started: Revision;
  current: Revision;
  lookedAgain: string;
  startOver: string;
}) {
  const start = new Date(Math.max(started.updatedAt.getTime(), started.changedAt?.getTime() ?? 0));
  const later = { gt: start };
  const query = { orderBy: { position: "asc" }, select: { id: true, title: true } } as const;
  const [sections, lessons] = await Promise.all([
    db.courseSection.findMany({ where: { courseId, archivedAt: null, updatedAt: later }, ...query }),
    db.lesson.findMany({
      where: {
        courseId,
        archivedAt: null,
        OR: [
          { updatedAt: later },
          { assignment: { updatedAt: later } },
          { resources: { some: { createdAt: later } } },
          { quiz: { OR: [{ updatedAt: later }, { questions: { some: { updatedAt: later } } }] } },
        ],
      },
      ...query,
    }),
  ]);
  const lessonsOrNames = current.changedAt?.getTime() !== started.changedAt?.getTime();
  return (
    <div role="alert" className="space-y-3 rounded-2xl border border-destructive p-5 text-sm">
      <p className="font-semibold">
        The studio changed this course after you started reading. It can&apos;t be published until you have looked again.
      </p>
      <ul className="list-disc space-y-1 pl-5">
        {current.updatedAt.getTime() !== started.updatedAt.getTime() ? (
          <li>Its title, the text on its page or its settings</li>
        ) : null}
        {sections.map((s) => (
          <li key={s.id}>Section “{s.title}”</li>
        ))}
        {lessons.map((l) => (
          <li key={l.id}>Lesson “{l.title}”</li>
        ))}
        {lessonsOrNames ? (
          <li>Also check the list of lessons and who teaches the course: something may be gone, in another order or renamed.</li>
        ) : null}
      </ul>
      <p className="flex flex-wrap gap-4 font-semibold">
        <Link href={lookedAgain} className="underline underline-offset-4">
          I have looked again
        </Link>
        <Link href={startOver} className="underline underline-offset-4">
          Start over
        </Link>
      </p>
    </div>
  );
}
