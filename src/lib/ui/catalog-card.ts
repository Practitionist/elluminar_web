/**
 * Server-side mappers: real Prisma Course/Project rows (with `organization` + active
 * list `prices` of its product included) → serializable card DTOs. Keep these on the server — they
 * touch BigInt via `displayFromPrices`.
 */

import type { CourseCardData } from "@/components/shared/course-card";
import type { ProjectCardData } from "@/components/shared/project-card";
import type { ProjectTier } from "@/generated/prisma/enums";
import { isProjectComingSoon } from "@/lib/commerce/project-availability";
import { pictureOf } from "@/lib/ui/picture";
import { displayFromPrices, type PriceLike } from "@/lib/ui/price";

type OrgRef = { slug: string; displayName: string };

type CourseInput = {
  kind?: string | null;
  level?: string | null;
  liveEnabled?: boolean | null;
  organization: OrgRef;
  product: { title: string; slug: string; prices: PriceLike[] } & Parameters<typeof pictureOf>[0];
};

type ProjectInput = {
  tier: ProjectTier;
  defenseRequired: boolean;
  durationWeeksMin?: number | null;
  durationWeeksMax?: number | null;
  partnerCompanyName?: string | null;
  organization: OrgRef;
  product: { title: string; slug: string; prices: PriceLike[] } & Parameters<typeof pictureOf>[0];
};

const LEVEL_LABEL: Record<string, string> = {
  BEGINNER: "Beginner",
  INTERMEDIATE: "Intermediate",
  ADVANCED: "Advanced",
};

const TIER_LABEL: Record<string, string> = {
  SPRINT: "Sprint",
  CAPSTONE: "Capstone",
  FLAGSHIP: "Flagship",
};

export function toCourseCardData(course: CourseInput): CourseCardData {
  const metaLabel = course.liveEnabled
    ? "Live cohort"
    : course.level
      ? (LEVEL_LABEL[course.level] ?? undefined)
      : undefined;
  return {
    title: course.product.title,
    href: `/courses/${course.organization.slug}/${course.product.slug}`,
    kindLabel: course.kind === "MINI" ? "Mini" : "Course",
    metaLabel,
    creatorLabel: course.organization.displayName,
    rating: null,
    ratingCount: null,
    price: displayFromPrices(course.product.prices),
    gradientKey: course.product.slug,
    picture: pictureOf(course.product),
  };
}

export function toProjectCardData(project: ProjectInput): ProjectCardData {
  const { durationWeeksMin: min, durationWeeksMax: max } = project;
  const durationLabel =
    min && max
      ? min === max
        ? `${min}-wk project`
        : `${min}–${max} wk project`
      : undefined;
  return {
    title: project.product.title,
    href: `/projects/${project.organization.slug}/${project.product.slug}`,
    tierLabel: TIER_LABEL[project.tier] ?? project.tier,
    durationLabel,
    partnerLabel: project.partnerCompanyName ?? project.organization.displayName,
    rating: null,
    ratingCount: null,
    price: displayFromPrices(project.product.prices),
    comingSoon: isProjectComingSoon(project),
    gradientKey: project.product.slug,
    picture: pictureOf(project.product),
    variant: "dark",
  };
}
