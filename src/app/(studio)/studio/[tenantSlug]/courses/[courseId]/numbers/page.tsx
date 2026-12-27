import { notFound } from "next/navigation";

import { StatCard } from "@/components/dashboard/stat-card";
import { NumbersHeading, NumbersSection, ResultsSection, TooFew } from "@/components/studio/numbers";
import { requireStudioTenant } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { courseNumbers } from "@/lib/numbers/studio";
import { parseUuidParam } from "@/lib/route-params";

export const metadata = { title: "Course numbers" };

export default async function CourseNumbersPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; courseId: string }>;
}) {
  const { tenantSlug, courseId: rawCourseId } = await params;
  const courseId = parseUuidParam(rawCourseId);
  const { tenant } = await requireStudioTenant(tenantSlug, "students.teach");
  const course = await db.course.findFirst({
    where: { id: courseId, organizationId: tenant.id },
    select: { product: { select: { title: true } } },
  });
  if (!course) notFound();
  const numbers = await courseNumbers(tenant.id, courseId);

  return (
    <div className="max-w-3xl space-y-6">
      <NumbersHeading title={course.product.title} back={`/studio/${tenantSlug}/courses/${courseId}`} />
      {numbers === null ? (
        <TooFew />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4">
            <StatCard icon="community" label="People who joined" value={numbers.joined.words} tone="info" />
            <StatCard
              icon="career"
              label="Finished the course"
              value={numbers.progress.at(-1)!.people.words}
              tone="success"
            />
          </div>
          <NumbersSection
            title="Progress"
            means="Each person is in one line, by how much of the course they have finished."
            columns={["Progress", "People"]}
            bars={numbers.progress}
          />
          {numbers.lessons.length > 0 ? (
            <NumbersSection
              title="Where people stop"
              means="How many finished this lesson or a later one. Where the bar gets shorter, people stopped."
              columns={["Lesson", "People who got this far"]}
              bars={numbers.lessons}
            />
          ) : null}
          {numbers.quizzes.map((quiz) => (
            <ResultsSection
              key={quiz.id}
              title={`Quiz: ${quiz.title}`}
              means="Each person's best try."
              people={quiz.people}
              bars={quiz.bars}
            />
          ))}
          {numbers.homework.map((homework) => (
            <ResultsSection
              key={homework.id}
              title={`Homework: ${homework.title}`}
              means="Each person's newest marked work."
              people={homework.people}
              bars={homework.bars}
            />
          ))}
        </>
      )}
    </div>
  );
}
