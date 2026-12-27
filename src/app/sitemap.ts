import type { MetadataRoute } from "next";

import { env } from "@/env";
import { publishedArticles } from "@/lib/blog/articles";
import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { db } from "@/lib/db";
import { portfoliosInSearch } from "@/lib/portfolio/public-view";

// Served on demand: the sitemap needs the DB, which isn't available when CI
// builds the app (placeholder connection strings). Crawler traffic is tiny.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = env.NEXT_PUBLIC_APP_URL;

  const [courses, projects, organizations, portfolios] = await Promise.all([
    db.course.findMany({
      where: { product: LISTED_WHERE },
      select: {
        product: { select: { slug: true, updatedAt: true } },
        organization: { select: { slug: true } },
      },
      take: 5000,
    }),
    db.project.findMany({
      where: { product: LISTED_WHERE },
      select: {
        product: { select: { slug: true, updatedAt: true } },
        organization: { select: { slug: true } },
      },
      take: 5000,
    }),
    db.organization.findMany({
      where: { status: "APPROVED" },
      select: { slug: true, updatedAt: true },
      take: 5000,
    }),
    portfoliosInSearch(),
  ]);

  const articles = publishedArticles();

  return [
    { url: base, priority: 1 },
    { url: `${base}/courses`, priority: 0.9 },
    { url: `${base}/projects`, priority: 0.9 },
    { url: `${base}/pricing`, priority: 0.8 },
    ...(articles.length > 0 ? [{ url: `${base}/blog`, priority: 0.7 }] : []),
    ...articles.map((a) => ({
      url: `${base}/blog/${a.name}`,
      lastModified: a.date,
      priority: 0.6,
    })),
    ...organizations.map((t) => ({
      url: `${base}/c/${t.slug}`,
      lastModified: t.updatedAt,
      priority: 0.7,
    })),
    ...courses.map((c) => ({
      url: `${base}/courses/${c.organization.slug}/${c.product.slug}`,
      lastModified: c.product.updatedAt,
      priority: 0.8,
    })),
    ...projects.map((p) => ({
      url: `${base}/projects/${p.organization.slug}/${p.product.slug}`,
      lastModified: p.product.updatedAt,
      priority: 0.8,
    })),
    ...portfolios.map((p) => ({
      url: `${base}/p/${p.slug}`,
      lastModified: p.updatedAt,
      priority: 0.5,
    })),
  ];
}
