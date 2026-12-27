import { notFound } from "next/navigation";

import { StatCard } from "@/components/dashboard/stat-card";
import { NumbersHeading, NumbersSection, ResultsSection, TooFew } from "@/components/studio/numbers";
import { requireStudioTenant } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { projectNumbers } from "@/lib/numbers/studio";
import { LEAST_PEOPLE } from "@/lib/numbers/threshold";
import { parseUuidParam } from "@/lib/route-params";

export const metadata = { title: "Project numbers" };

export default async function ProjectNumbersPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; projectId: string }>;
}) {
  const { tenantSlug, projectId: rawProjectId } = await params;
  const projectId = parseUuidParam(rawProjectId);
  const { tenant } = await requireStudioTenant(tenantSlug, "students.teach");
  const project = await db.project.findFirst({
    where: { id: projectId, organizationId: tenant.id },
    select: { product: { select: { title: true } } },
  });
  if (!project) notFound();
  const numbers = await projectNumbers(tenant.id, projectId);

  return (
    <div className="max-w-3xl space-y-6">
      <NumbersHeading title={project.product.title} back={`/studio/${tenantSlug}/projects/${projectId}`} />
      {numbers === null ? (
        <TooFew />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4">
            <StatCard icon="community" label="People who joined" value={numbers.joined.words} tone="info" />
            <StatCard icon="career" label="Got the final marking" value={numbers.results.people.words} tone="success" />
          </div>
          <NumbersSection
            title="Where people are"
            means="Each person is in one line. Of someone who did the project more than once, the newest time counts."
            columns={["Now", "People"]}
            bars={numbers.standing}
          />
          {numbers.steps ? (
            <NumbersSection
              title="Where people stop"
              means={`How many handed in this step or a later one, of the people with the version on sale, or the last one that was (${numbers.steps.people.words}).`}
              columns={["Step", "People who got this far"]}
              bars={numbers.steps.bars}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              Fewer than {LEAST_PEOPLE} people have the version on sale, or the last one that was, so there is nothing to show about its steps yet.
            </p>
          )}
          <ResultsSection
            title="Results"
            means="The result of the final marking."
            people={numbers.results.people}
            bars={numbers.results.bars}
          />
        </>
      )}
    </div>
  );
}
