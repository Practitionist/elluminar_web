import "server-only";

import { unstable_cache } from "next/cache";

import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { isProjectComingSoon } from "@/lib/commerce/project-availability";
import { getCompanyDetails } from "@/lib/company";
import { missingCompanyDetails } from "@/lib/company-fields";
import { db } from "@/lib/db";
import { getPaymentProvider } from "@/lib/payments";

export type OnSale = { courses: boolean; projects: boolean; plans: string[] };

const NOTHING: OnSale = { courses: false, projects: false, plans: [] };

const priced = { ...LISTED_WHERE, prices: { some: { active: true } } };

const listed = unstable_cache(
  async (): Promise<OnSale> => {
    const [course, projects, plans] = await Promise.all([
      db.product.findFirst({ where: { ...priced, type: "COURSE" }, select: { id: true } }),
      db.project.findMany({ where: { product: priced }, select: { tier: true, defenseRequired: true } }),
      db.product.findMany({
        where: { type: "PLAN", status: "PUBLISHED", plan: { audience: "LEARNER" }, prices: { some: { active: true } } },
        select: { slug: true },
      }),
    ]);
    return {
      courses: course !== null,
      projects: projects.some((p) => !isProjectComingSoon(p)),
      plans: plans.map((p) => p.slug),
    };
  },
  ["on-sale"],
  { revalidate: 300 },
);

/**
 * What can really be bought, for the public words that change at launch. Nothing is, until the company's details are
 * filled in and live payments are on. Like `getCompanyDetails`, a page without a database says "nothing".
 */
export async function whatIsOnSale(): Promise<OnSale> {
  const provider = getPaymentProvider();
  if (!provider.isConfigured() || provider.mode() !== "LIVE") return NOTHING;
  if (missingCompanyDetails(await getCompanyDetails()).length > 0) return NOTHING;
  try {
    return await listed();
  } catch (err) {
    console.error("[on sale]", err);
    return NOTHING;
  }
}

export const anythingOnSale = ({ courses, projects, plans }: OnSale) => courses || projects || plans.length > 0;
