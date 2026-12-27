import Link from "next/link";
import { notFound } from "next/navigation";

import { requireStudioTenant } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { parseUuidParam } from "@/lib/route-params";

import { QuizEditor } from "./quiz-editor";

export const metadata = { title: "Quiz editor" };

export default async function QuizEditorPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; courseId: string; lessonId: string }>;
}) {
  const { tenantSlug, courseId: rawCourseId, lessonId: rawLessonId } = await params;
  const { tenant } = await requireStudioTenant(tenantSlug, ["ORG_OWNER", "ORG_ADMIN", "ORG_INSTRUCTOR"]);
  const courseId = parseUuidParam(rawCourseId);
  const lessonId = parseUuidParam(rawLessonId);

  const questionArgs = {
    orderBy: { position: "asc" },
    include: { options: { orderBy: { position: "asc" } } },
  } as const;
  // Only a QUIZ lesson takes a quiz (same rule as `upsertQuiz`): opening this
  // page on another lesson type must not create one.
  const lesson = await db.lesson.findFirst({
    where: { id: lessonId, courseId, organizationId: tenant.id, type: "QUIZ", archivedAt: null },
    include: { quiz: { include: { questions: questionArgs } } },
  });
  if (!lesson) notFound();

  const quiz =
    lesson.quiz ??
    (await db.quiz.create({
      data: { organizationId: tenant.id, lessonId, title: lesson.title },
      include: { questions: questionArgs },
    }));

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`/studio/${tenantSlug}/courses/${courseId}`}
          className="text-sm font-semibold text-muted-foreground hover:text-foreground"
        >
          ← Back to course
        </Link>
        <h1 className="mt-1 font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Quiz: {lesson.title}
        </h1>
      </div>
      <QuizEditor
        tenantSlug={tenantSlug}
        courseId={courseId}
        lessonId={lessonId}
        quiz={{
          id: quiz.id,
          title: quiz.title,
          passPct: Math.round(quiz.passBps / 100),
          maxAttempts: quiz.maxAttempts,
          timeLimitSec: quiz.timeLimitSec,
          drawCount: quiz.drawCount,
          shuffleQuestions: quiz.shuffleQuestions,
          showAnswers: quiz.showAnswers,
          questions: quiz.questions.map((q) => ({
            id: q.id,
            type: q.type,
            prompt: q.prompt,
            options: q.options.map((o) => o.label),
            correct: {
              index: q.options.findIndex((o) => o.isCorrect),
              indexes: q.options.flatMap((o, i) => (o.isCorrect ? [i] : [])),
              text: q.correctText ?? undefined,
            },
            points: q.points,
            explanation: q.explanation ?? "",
            poolTag: q.poolTag ?? "",
          })),
        }}
      />
    </div>
  );
}
