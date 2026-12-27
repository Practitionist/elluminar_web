import type { Metadata } from "next";
import { notFound } from "next/navigation";

import type { Prisma } from "@/generated/prisma/client";
import { CourseCard, GradientThumb, Pill, ProjectCard } from "@/components/shared";
import { canBuy, canSell } from "@/lib/auth/tenant-access";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
import { db } from "@/lib/db";
import { shareMetadata } from "@/lib/seo/share";
import { toCourseCardData, toProjectCardData } from "@/lib/ui/catalog-card";
import { PICTURE_SELECT } from "@/lib/ui/picture";

function initialsOf(name: string) {
  return (
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "•"
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}): Promise<Metadata> {
  const { tenantSlug } = await params;
  const tenant = await db.organization.findUnique({
    where: { slug: tenantSlug, status: "APPROVED" },
    select: { displayName: true, about: true },
  });
  if (!tenant) return {};
  return shareMetadata({
    title: tenant.displayName,
    description: tenant.about,
    path: `/c/${tenantSlug}`,
  });
}

export default async function StorefrontPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const onThisPage = {
    status: "PUBLISHED",
    visibility: { in: ["MARKETPLACE", "STUDIO_PAGE_ONLY"] },
  } satisfies Prisma.ProductWhereInput;
  const tenant = await db.organization.findUnique({
    // The page speaks for the organization in public, so only an approved one has it.
    where: { slug: tenantSlug, status: "APPROVED" },
    include: {
      courses: {
        where: { product: onThisPage },
        include: {
          product: {
            select: {
              title: true,
              slug: true,
              ...PICTURE_SELECT,
              prices: { where: OWN_LIST_PRICE, include: { periods: true } },
            },
          },
        },
        orderBy: { product: { publishedAt: "desc" } },
      },
      projects: {
        where: { product: onThisPage },
        include: {
          product: {
            select: {
              title: true,
              slug: true,
              ...PICTURE_SELECT,
              prices: { where: { ...OWN_LIST_PRICE, mentorLevel: null } },
            },
          },
        },
        orderBy: { product: { publishedAt: "desc" } },
      },
    },
  });
  if (!tenant) notFound();

  const about = tenant.about;
  const buys = canBuy(tenant);
  const { courses, projects } = canSell(tenant) ? tenant : { courses: [], projects: [] };
  const programs = buys
    ? await db.program.findMany({
        where: { organizationId: tenant.id, status: "ACTIVE" },
        include: {
          _count: { select: { items: true, groups: true } },
        },
        orderBy: { updatedAt: "desc" },
      })
    : [];

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-12">
      <header className="border-border flex flex-col items-center gap-5 border-b pb-10 text-center sm:flex-row sm:items-start sm:text-left">
        <span className="bg-primary-subtle text-primary-subtle-foreground inline-flex size-16 shrink-0 items-center justify-center rounded-2xl text-xl font-extrabold">
          {initialsOf(tenant.displayName)}
        </span>
        <div>
          <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <h1 className="font-display text-3xl font-medium tracking-tight sm:text-4xl">
              {tenant.displayName}
            </h1>
            {tenant.type !== "STUDIO" && (
              <Pill tone="neutral">{tenant.type === "COLLEGE" ? "College" : "Company"}</Pill>
            )}
          </div>
          {about && <p className="text-muted-foreground mt-3 max-w-2xl">{about}</p>}
        </div>
      </header>

      {buys && (
        <section className="mt-12">
          <h2 className="font-display text-2xl font-medium tracking-tight">Programs</h2>
          {programs.length === 0 ? (
            <p className="text-muted-foreground mt-3 text-sm">
              Program details are shared with enrolled cohorts.
            </p>
          ) : (
            <div className="mt-5 grid gap-5 sm:grid-cols-2">
              {programs.map((program) => (
                <div
                  key={program.id}
                  className="border-border bg-card overflow-hidden rounded-2xl border"
                >
                  <GradientThumb keyer={program.id} className="h-20" />
                  <div className="p-5">
                    <h3 className="text-foreground line-clamp-2 text-[0.95rem] leading-snug font-extrabold">
                      {program.title}
                    </h3>
                    <p className="text-muted-foreground mt-1.5 text-sm">
                      {program._count.items} items · {program._count.groups} cohorts
                    </p>
                    <p className="text-muted-foreground mt-3 text-xs font-semibold">
                      Cohort-based · certificate on completion
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="mt-12">
        <h2 className="font-display text-2xl font-medium tracking-tight">Courses</h2>
        {courses.length === 0 ? (
          <p className="text-muted-foreground mt-3 text-sm">No published courses yet.</p>
        ) : (
          <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((course) => (
              <CourseCard
                key={course.id}
                course={toCourseCardData({ ...course, organization: tenant })}
              />
            ))}
          </div>
        )}
      </section>

      <section className="mt-12">
        <h2 className="font-display text-2xl font-medium tracking-tight">Mentor-guided projects</h2>
        {projects.length === 0 ? (
          <p className="text-muted-foreground mt-3 text-sm">No published projects yet.</p>
        ) : (
          <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
              <ProjectCard
                key={project.id}
                project={toProjectCardData({ ...project, organization: tenant })}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
