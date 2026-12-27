import Link from "next/link";
import { notFound } from "next/navigation";

import { Pill, type PillTone } from "@/components/shared";
import { DecisionNote } from "@/components/studio/decision-note";
import { WaitingCount } from "@/components/studio/waiting-count";
import { PictureForm } from "@/components/studio/picture-form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { roleMay } from "@/lib/auth/permissions";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { requireStudioTenant } from "@/lib/auth/session";
import { canSell } from "@/lib/auth/tenant-access";
import { cohortStatusAt } from "@/lib/commerce/cohort-seats";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
import { loadNameChoices } from "@/lib/content-names";
import { db } from "@/lib/db";
import { isoDay, istDay } from "@/lib/ist";
import { lastDecision } from "@/lib/moderation";
import { parseUuidParam } from "@/lib/route-params";
import { isStorageConfigured } from "@/lib/storage";
import { cohortLabel } from "@/lib/ui/cohort-status";
import { PICTURE_SELECT, pictureOf } from "@/lib/ui/picture";
import { isVideoUploadAvailable } from "@/lib/video";

import { CohortsPanel } from "./cohorts-panel";
import { CoursePricingForm } from "./course-pricing-form";
import { CourseSettingsForm } from "./course-settings-form";
import { CurriculumBuilder } from "./curriculum-builder";
import { InstructorsForm } from "./instructors-form";
import { PublishControls } from "./publish-controls";

export const metadata = { title: "Edit course" };

const STATUS_TONE: Record<string, PillTone> = {
  PUBLISHED: "success",
  IN_REVIEW: "distinction",
  DRAFT: "neutral",
};

export default async function CourseEditorPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; courseId: string }>;
}) {
  const { tenantSlug, courseId: rawCourseId } = await params;
  const courseId = parseUuidParam(rawCourseId);
  const { tenant, session, membership } = await requireStudioTenant(tenantSlug, "content.edit");

  const course = await db.course.findFirst({
    where: { id: courseId, organizationId: tenant.id },
    include: {
      instructors: {
        orderBy: { position: "asc" },
        select: { membership: { select: { user: { select: { id: true, name: true } } } } },
      },
      sections: {
        where: { archivedAt: null },
        orderBy: { position: "asc" },
        include: {
          lessons: {
            where: { archivedAt: null },
            orderBy: { position: "asc" },
            include: {
              videoAsset: { select: { provider: true } },
              videoUploads: { select: { id: true, status: true, failure: true } },
              resources: { select: { id: true, title: true } },
            },
          },
        },
      },
      product: {
        include: { prices: { where: OWN_LIST_PRICE }, thumbnailAsset: PICTURE_SELECT.thumbnailAsset },
      },
      cohorts: {
        orderBy: { startsAt: "desc" },
        include: { prices: { where: { currency: "INR", region: null } } },
      },
    },
  });
  if (!course) notFound();

  const categories = await db.category.findMany({ orderBy: { position: "asc" } });
  const nameChoices = await loadNameChoices(tenant.id);
  const decision = await lastDecision({ courseId: course.id }, course.product.publishedAt);
  const price = course.product.prices[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
              {course.product.title}
            </h1>
            <Pill tone={STATUS_TONE[course.product.status] ?? "neutral"}>
              {course.product.status.toLowerCase().replace("_", " ")}
            </Pill>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            <Link href={`/c/${tenantSlug}`} className="hover:underline">
              /c/{tenantSlug}
            </Link>
            /{course.product.slug}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {roleMay(membership?.role, "students.teach") || isPlatformAdmin(session.user.role) ? (
            <Link
              href={`/studio/${tenantSlug}/courses/${course.id}/numbers`}
              className="text-sm font-semibold underline underline-offset-4"
            >
              Numbers
            </Link>
          ) : null}
          <Link
            href={`/courses/${tenantSlug}/${course.product.slug}`}
            target="_blank"
            className="text-sm font-semibold underline underline-offset-4"
          >
            See the page as a buyer
          </Link>
          <PublishControls
            tenantSlug={tenantSlug}
            courseId={course.id}
            status={course.product.status}
          />
        </div>
      </div>

      <DecisionNote decision={decision} />
      <WaitingCount productId={course.id} />

      <Tabs defaultValue="curriculum">
        <TabsList>
          <TabsTrigger value="curriculum">Curriculum</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="pricing">Pricing</TabsTrigger>
          <TabsTrigger value="cohorts">Cohorts</TabsTrigger>
        </TabsList>
        <TabsContent value="curriculum" className="mt-6">
          <CurriculumBuilder
            tenantSlug={tenantSlug}
            courseId={course.id}
            canUploadVideo={isVideoUploadAvailable()}
            sections={course.sections.map((s) => ({
              id: s.id,
              title: s.title,
              lessons: s.lessons.map((l) => ({
                id: l.id,
                title: l.title,
                type: l.type,
                isFreePreview: l.isFreePreview,
                releaseAfterDays: l.releaseAfterDays,
                durationSec: l.durationSec,
                video: l.videoAsset
                  ? l.videoAsset.provider === "EXTERNAL"
                    ? "link"
                    : "uploaded"
                  : null,
                upload: l.videoUploads[0] ?? null,
                body: l.body,
                resources: l.resources.map((r) => ({
                  id: r.id,
                  title: r.title ?? "",
                })),
              })),
            }))}
          />
        </TabsContent>
        <TabsContent value="settings" className="mt-6 space-y-6">
          <PictureForm
            tenantSlug={tenantSlug}
            itemType="COURSE"
            itemId={course.id}
            slug={course.product.slug}
            picture={pictureOf(course.product)}
            canUpload={!isStorageConfigured() ? "off" : canSell(tenant) ? "yes" : "not-approved"}
          />
          <CourseSettingsForm
            tenantSlug={tenantSlug}
            courseId={course.id}
            categories={categories.map((c) => ({ id: c.id, name: c.name }))}
            defaults={{
              title: course.product.title,
              subtitle: course.product.summary ?? "",
              description: course.description ?? "",
              level: course.level,
              categoryId: course.product.categoryId ?? "",
              tags: course.product.tags.join(", "),
              outcomes: course.outcomes.join("\n"),
              prerequisites: course.prerequisites.join("\n"),
              visibility: course.product.visibility,
              selfPacedEnabled: course.selfPacedEnabled,
              liveEnabled: course.liveEnabled,
              estimatedHours: course.estimatedMinutes != null ? course.estimatedMinutes / 60 : null,
              certificateEnabled: course.certificateEnabled,
            }}
          />
          <InstructorsForm
            tenantSlug={tenantSlug}
            courseId={course.id}
            canEdit={
              roleMay(membership?.role, "names.choose") || isPlatformAdmin(session.user.role)
            }
            choices={nameChoices}
            current={course.instructors.map(({ membership: { user } }) => ({
              userId: user.id,
              name: user.name,
            }))}
          />
        </TabsContent>
        <TabsContent value="pricing" className="mt-6">
          <CoursePricingForm
            tenantSlug={tenantSlug}
            courseId={course.id}
            defaults={{
              amountRupees: price ? Number(price.amountMinor) / 100 : null,
              compareAtRupees: price?.compareAtMinor
                ? Number(price.compareAtMinor) / 100
                : null,
            }}
          />
        </TabsContent>
        <TabsContent value="cohorts" className="mt-6">
          <CohortsPanel
            tenantSlug={tenantSlug}
            courseId={course.id}
            canCancel={
              roleMay(membership?.role, "cohorts.cancel") || isPlatformAdmin(session.user.role)
            }
            cohorts={course.cohorts.map((c) => ({
              id: c.id,
              name: c.name,
              slug: c.slug,
              startsAt: isoDay(istDay(c.startsAt)),
              endsAt: c.endsAt && isoDay(istDay(c.endsAt)),
              // Without a day of its own a cohort closes when it starts.
              lastDayToJoin: isoDay(
                Math.min(istDay(c.enrollmentClosesAt ?? c.startsAt), istDay(c.startsAt) - 1),
              ),
              capacity: c.capacity,
              state: cohortLabel(c),
              hasStarted: c.status !== "DRAFT" && c.startsAt <= new Date(),
              isEnded: ["CANCELLED", "COMPLETED"].includes(cohortStatusAt(c)),
              cancelReason: c.cancelReason,
              seatPriceRupees: c.prices[0] ? Number(c.prices[0].amountMinor) / 100 : null,
            }))}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
