import type { MetadataRoute } from "next";

import { env } from "@/env";
import { db } from "@/lib/db";

// Served on demand: the sitemap needs the DB, which isn't available when CI
// builds the app (placeholder connection strings). Crawler traffic is tiny.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = env.NEXT_PUBLIC_APP_URL;

  const [courses, projects, organizations] = await Promise.all([
    db.course.findMany({
      where: { status: "PUBLISHED", visibility: "MARKETPLACE" },
      select: { slug: true, updatedAt: true, organization: { select: { slug: true } } },
      take: 5000,
    }),
    db.project.findMany({
      where: { status: "PUBLISHED", visibility: "MARKETPLACE" },
      select: { slug: true, updatedAt: true, organization: { select: { slug: true } } },
      take: 5000,
    }),
    db.organization.findMany({
      where: { status: "APPROVED" },
      select: { slug: true, updatedAt: true },
      take: 5000,
    }),
  ]);

  return [
    { url: base, priority: 1 },
    { url: `${base}/courses`, priority: 0.9 },
    { url: `${base}/projects`, priority: 0.9 },
    { url: `${base}/pricing`, priority: 0.8 },
    ...organizations.map((t) => ({
      url: `${base}/c/${t.slug}`,
      lastModified: t.updatedAt,
      priority: 0.7,
    })),
    ...courses.map((c) => ({
      url: `${base}/courses/${c.organization.slug}/${c.slug}`,
      lastModified: c.updatedAt,
      priority: 0.8,
    })),
    ...projects.map((p) => ({
      url: `${base}/projects/${p.organization.slug}/${p.slug}`,
      lastModified: p.updatedAt,
      priority: 0.8,
    })),
  ];
}
