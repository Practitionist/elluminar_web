import Link from "next/link";
import { notFound } from "next/navigation";

import { Pill, type PillTone } from "@/components/shared";
import { DecisionNote } from "@/components/studio/decision-note";
import { PictureForm } from "@/components/studio/picture-form";
import { WaitingCount } from "@/components/studio/waiting-count";
import { roleMay } from "@/lib/auth/permissions";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { requireStudioTenant } from "@/lib/auth/session";
import { canSell } from "@/lib/auth/tenant-access";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { projectNetBlocker } from "@/lib/commerce/project-price-floor";
import { loadNameChoices } from "@/lib/content-names";
import { db } from "@/lib/db";
import { lastDecision } from "@/lib/moderation";
import { taxFromInclusive } from "@/lib/money";
import { parseUuidParam } from "@/lib/route-params";
import { isStorageConfigured } from "@/lib/storage";
import { PICTURE_SELECT, pictureOf } from "@/lib/ui/picture";

import { projectGaps } from "@/lib/learning/project-content";
import { NEWEST_VERSION, VERSION_CONTENT } from "@/lib/learning/project-versions";

import { AuthorForm } from "./author-form";
import { BriefEditor, MarkingGuideEditor, StepsEditor } from "./project-content-editor";
import { ProjectEditorForms } from "./project-editor-forms";
import { VersionStatus } from "./version-status";

export const metadata = { title: "Edit project" };

const STATUS_TONE: Record<string, PillTone> = {
  PUBLISHED: "success",
  DRAFT: "neutral",
  ARCHIVED: "neutral",
};

export default async function ProjectEditorPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; projectId: string }>;
}) {
  const { tenantSlug, projectId: rawProjectId } = await params;
  const projectId = parseUuidParam(rawProjectId);
  const { tenant, session, membership } = await requireStudioTenant(tenantSlug, "content.edit");

  const project = await db.project.findFirst({
    where: { id: projectId, organizationId: tenant.id },
    include: {
      author: { select: { user: { select: { id: true, name: true } } } },
      versions: { ...NEWEST_VERSION, include: VERSION_CONTENT },
      product: {
        include: {
          prices: { where: OWN_LIST_PRICE },
          thumbnailAsset: PICTURE_SELECT.thumbnailAsset,
          publishedVersion: { select: { number: true, includedReviews: true } },
        },
      },
    },
  });
  const version = project?.versions[0];
  if (!project || !version) notFound();
  const gaps = projectGaps({
    includedReviews: version.includedReviews,
    steps: version.steps,
    criteria: version.rubric.criteria,
  });
  const onSale = project.product.status === "PUBLISHED" ? project.product.publishedVersion : null;
  const state = version.approvedAt ? "approved" : version.submittedAt ? "waiting" : "draft";
  const seen = { versionId: version.id, updatedAt: version.updatedAt };
  const editing = { tenantSlug, projectId: project.id, state, seen } as const;

  const basePrice = project.product.prices.find((p) => p.mentorLevel === null);
  const seniorPrice = project.product.prices.find((p) => p.mentorLevel === "SENIOR");
  const principalPrice = project.product.prices.find((p) => p.mentorLevel === "PRINCIPAL");

  // A price saved earlier can fall below the floor when a mentor fee or GST changes.
  const priced = onSale ?? version;
  const gstRateBps = await getGstRateBps();
  const blockedPrices: string[] = [];
  for (const [label, price] of [
    ["Base", basePrice],
    ["Senior mentor", seniorPrice],
    ["Principal mentor", principalPrice],
  ] as const) {
    if (!price) continue;
    const { taxableMinor } = taxFromInclusive(price.amountMinor, gstRateBps);
    if (await projectNetBlocker(db, project, priced, taxableMinor)) blockedPrices.push(label);
  }

  const nameChoices = await loadNameChoices(tenant.id);
  const decision = await lastDecision({ projectId: project.id }, project.product.publishedAt);
  const steps = version.steps.map((m) => ({
    title: m.title,
    description: m.description,
    expectedWeek: m.expectedWeek,
    isReviewCheckpoint: m.isReviewCheckpoint,
    deliverables: m.deliverables,
  }));
  const criteria = version.rubric.criteria.map((c) => ({
    name: c.name,
    description: c.description ?? "",
    weightBps: c.weightBps,
    levels: c.levels.map((l) => ({
      label: l.label,
      description: l.description ?? "",
      scoreBps: l.scoreBps,
    })),
  }));

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          {project.product.title}
        </h1>
        <Pill tone="distinction">{project.tier.toLowerCase()}</Pill>
        <Pill tone={STATUS_TONE[project.product.status] ?? "neutral"}>
          {project.product.status.toLowerCase()}
        </Pill>
        {roleMay(membership?.role, "students.teach") || isPlatformAdmin(session.user.role) ? (
          <Link
            href={`/studio/${tenantSlug}/projects/${project.id}/numbers`}
            className="text-sm font-semibold underline underline-offset-4"
          >
            Numbers
          </Link>
        ) : null}
      </div>

      <DecisionNote decision={decision} />
      <WaitingCount productId={project.id} />

      <ProjectEditorForms
        tenantSlug={tenantSlug}
        projectId={project.id}
        blockedPrices={blockedPrices}
        defaults={{
          title: project.product.title,
          summary: project.product.summary ?? "",
          techStack: project.techStack.join(", "),
          visibility: project.product.visibility,
          baseRupees: basePrice ? Number(basePrice.amountMinor) / 100 : null,
          seniorRupees: seniorPrice ? Number(seniorPrice.amountMinor) / 100 : null,
          principalRupees: principalPrice ? Number(principalPrice.amountMinor) / 100 : null,
        }}
      />

      <PictureForm
        tenantSlug={tenantSlug}
        itemType="PROJECT"
        itemId={project.id}
        slug={project.product.slug}
        picture={pictureOf(project.product)}
        canUpload={!isStorageConfigured() ? "off" : canSell(tenant) ? "yes" : "not-approved"}
      />

      <AuthorForm
        tenantSlug={tenantSlug}
        projectId={project.id}
        canEdit={roleMay(membership?.role, "names.choose") || isPlatformAdmin(session.user.role)}
        choices={nameChoices}
        current={project.author ? { userId: project.author.user.id, name: project.author.user.name } : null}
      />

      <VersionStatus
        tenantSlug={tenantSlug}
        projectId={project.id}
        number={version.number}
        state={state}
        onSaleNumber={onSale?.number ?? null}
        gaps={gaps}
      />

      {/* A form starts again only when its own part was changed, so saving one keeps what is typed in the others. */}
      <BriefEditor key={`brief-${version.brief}`} {...editing} brief={version.brief} />

      <StepsEditor
        key={`steps-${version.includedReviews}-${JSON.stringify(steps)}`}
        {...editing}
        includedReviews={version.includedReviews}
        steps={steps}
      />

      <MarkingGuideEditor
        key={`guide-${JSON.stringify(criteria)}`}
        {...editing}
        criteria={criteria}
      />
    </div>
  );
}
