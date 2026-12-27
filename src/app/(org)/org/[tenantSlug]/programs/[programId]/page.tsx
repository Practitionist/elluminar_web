import Link from "next/link";
import { notFound } from "next/navigation";

import { Pill, type PillTone } from "@/components/shared";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { requireOrgTenant } from "@/lib/auth/session";
import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { isProjectComingSoon } from "@/lib/commerce/project-availability";
import { db } from "@/lib/db";
import { contractItemWhere } from "@/lib/enterprise/contract-items";
import { freezingLicenseWhere, PROGRAM_FROZEN_MESSAGE } from "@/lib/enterprise/program-freeze";
import { parseUuidParam } from "@/lib/route-params";

import { ProgramBuilder } from "./program-builder";
import { ProgramGroupsPanel } from "./program-groups-panel";
import { ProgramFormDialog } from "../program-form-dialog";
import { ProgramStatusButton } from "./program-status-button";

export const metadata = { title: "Program builder" };

const PROGRAM_STATUS_TONE: Record<string, PillTone> = {
  DRAFT: "neutral",
  ACTIVE: "success",
  ARCHIVED: "neutral",
};

export default async function ProgramBuilderPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; programId: string }>;
}) {
  const { tenantSlug, programId: rawProgramId } = await params;
  const programId = parseUuidParam(rawProgramId);
  const { session, tenant } = await requireOrgTenant(tenantSlug, "portal.view");

  const program = await db.program.findFirst({
    where: { id: programId, organizationId: tenant.id },
    include: {
      certificateTemplate: true,
      items: {
        orderBy: { position: "asc" },
        include: {
          product: {
            select: { title: true, project: { select: { tier: true, defenseRequired: true } } },
          },
        },
      },
      groups: {
        orderBy: { createdAt: "desc" },
        include: { _count: { select: { enrollments: true } } },
      },
      licenses: {
        where: { status: "ACTIVE" },
        include: {
          seatsAssigned: {
            where: { status: "ACTIVATED" },
            include: {
              user: { select: { name: true, email: true } },
              // A seat has one enrolment in the program (`enrollSeatsInProgramGroup`).
              programEnrollments: {
                where: { programGroup: { programId }, status: { not: "DROPPED" } },
                select: { programGroupId: true },
              },
            },
          },
        },
      },
    },
  });
  if (!program) notFound();
  const frozen =
    (await db.license.count({
      where: { programId: program.id, organizationId: tenant.id, ...freezingLicenseWhere },
    })) > 0;
  // Platform staff may still change them; the action writes that to the audit log.
  const readOnly = frozen && !isPlatformAdmin(session.user.role);

  // Same set `addProgramItem` accepts: the org's own titles plus the marketplace, as far as a contract may include it.
  // PUBLISHED alone would list every tenant's private and storefront-only titles.
  const attachable = {
    status: "PUBLISHED" as const,
    OR: [{ organizationId: tenant.id }, LISTED_WHERE],
    AND: [contractItemWhere(tenant.id)],
  };
  const [courses, projects] = await Promise.all([
    db.product.findMany({
      where: { type: "COURSE", ...attachable },
      select: { id: true, title: true },
      orderBy: { title: "asc" },
      take: 200,
    }),
    db.project.findMany({
      where: { product: attachable },
      select: { id: true, product: { select: { title: true } }, tier: true, defenseRequired: true },
      orderBy: { product: { title: "asc" } },
      take: 200,
    }),
  ]);

  const coBrandPartnerName = program.certificateTemplate?.coBrandPartnerName ?? "";
  const activatedSeats = program.licenses.flatMap((l) =>
    l.seatsAssigned.map((s) => ({
      id: s.id,
      label: `${s.user?.name ?? s.inviteEmail} (${s.user?.email ?? "invited"})`,
      groupId: s.programEnrollments[0]?.programGroupId ?? null,
    })),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href={`/org/${tenantSlug}/programs`}
            className="text-muted-foreground hover:text-foreground text-sm"
          >
            ← Programs
          </Link>
          <div className="mt-1 flex items-center gap-2">
            <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
              {program.title}
            </h1>
            <Pill tone={PROGRAM_STATUS_TONE[program.status] ?? "neutral"}>
              {program.status.toLowerCase()}
            </Pill>
          </div>
          {coBrandPartnerName && (
            <p className="text-muted-foreground mt-1 text-sm">
              Certificate co-branded with {coBrandPartnerName}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <ProgramFormDialog
            tenantSlug={tenantSlug}
            program={{
              id: program.id,
              title: program.title,
              slug: program.slug,
              description: program.description ?? "",
              coBrandPartnerName,
            }}
          />
          <ProgramStatusButton
            tenantSlug={tenantSlug}
            programId={program.id}
            status={program.status}
          />
        </div>
      </div>

      <div className="border-border bg-card rounded-2xl border p-5">
        <div className="text-base font-extrabold">Sequence</div>
        {frozen ? (
          <p className="text-muted-foreground mt-1 text-sm">{PROGRAM_FROZEN_MESSAGE}</p>
        ) : null}
        <div className="mt-4">
          <ProgramBuilder
            readOnly={readOnly}
            tenantSlug={tenantSlug}
            programId={program.id}
            items={program.items.map((i) => ({
              id: i.id,
              itemType: i.productType,
              title: i.product.project
                ? `${i.product.title} (${i.product.project.tier.toLowerCase()})`
                : i.product.title,
              required: i.required,
              comingSoon: i.product.project ? isProjectComingSoon(i.product.project) : false,
              unlockAfterItemId: i.unlockAfterItemId,
            }))}
            courses={courses}
            projects={projects.map((p) => ({
              id: p.id,
              title: `${p.product.title} (${p.tier.toLowerCase()})`,
              comingSoon: isProjectComingSoon(p),
            }))}
          />
        </div>
      </div>

      <ProgramGroupsPanel
        tenantSlug={tenantSlug}
        programId={program.id}
        groups={program.groups.map((c) => ({
          id: c.id,
          name: c.name,
          status: c.status,
          startsAt: c.startsAt?.toISOString() ?? null,
          endsAt: c.endsAt?.toISOString() ?? null,
          capacity: c.capacity,
          enrolled: c._count.enrollments,
        }))}
        activatedSeats={activatedSeats}
      />
    </div>
  );
}
