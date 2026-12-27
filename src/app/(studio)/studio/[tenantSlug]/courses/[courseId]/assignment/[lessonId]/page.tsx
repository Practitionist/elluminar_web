import Link from "next/link";
import { notFound } from "next/navigation";

import { requireStudioTenant } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { parseUuidParam } from "@/lib/route-params";

import { AssignmentEditorForm } from "./assignment-editor-form";

export const metadata = { title: "Assignment editor" };

export default async function AssignmentEditorPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; courseId: string; lessonId: string }>;
}) {
  const { tenantSlug, courseId: rawCourseId, lessonId: rawLessonId } = await params;
  const courseId = parseUuidParam(rawCourseId);
  const lessonId = parseUuidParam(rawLessonId);
  const { tenant } = await requireStudioTenant(tenantSlug, ["ORG_OWNER", "ORG_ADMIN", "ORG_INSTRUCTOR"]);

  const lesson = await db.lesson.findFirst({
    where: { id: lessonId, courseId, organizationId: tenant.id, archivedAt: null },
    include: { assignment: true },
  });
  if (!lesson) notFound();

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <Link
          href={`/studio/${tenantSlug}/courses/${courseId}`}
          className="text-sm font-semibold text-muted-foreground hover:text-foreground"
        >
          ← Back to course
        </Link>
        <h1 className="mt-1 font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Assignment: {lesson.title}
        </h1>
      </div>
      <AssignmentEditorForm
        tenantSlug={tenantSlug}
        courseId={courseId}
        lessonId={lessonId}
        defaults={{
          title: lesson.assignment?.title ?? lesson.title,
          instructions: lesson.assignment?.instructions ?? "",
          gradingType: lesson.assignment?.gradingType ?? "MANUAL",
          maxPoints: lesson.assignment?.maxPoints ?? 100,
          submissionKinds: lesson.assignment?.submissionKinds ?? ["TEXT"],
          allowResubmission: lesson.assignment?.allowResubmission ?? true,
        }}
      />
    </div>
  );
}
