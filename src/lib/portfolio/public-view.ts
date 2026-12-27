import "server-only";

import { cache } from "react";

import type { Prisma } from "@/generated/prisma/client";
import { consentedUserIds, hasConsent } from "@/lib/consent";
import { db } from "@/lib/db";
import { formatScore } from "@/lib/learning/marking";
import { portfoliosOn } from "@/lib/portfolio/switch";
import { httpUrlSchema } from "@/lib/validation/url";
import { slugSchema } from "@/lib/validation/tenant";

/**
 * Everything a portfolio page may show, and nothing else: the page reads only this.
 *
 * - It is there only while its owner shares it, agrees to it (`PORTFOLIO_PUBLIC`), and is neither banned nor erased, staff have
 *   not hidden it, and the switch `portfolio` is on. Otherwise it is null, exactly as for an address that never was.
 * - A passed project is shown through its certificate. One that is revoked or expired is left out without a word, and so is a
 *   project that did not pass. Nothing counts or names what is left out.
 * - Left out on purpose: email, phone, college or company, who issued a certificate, the mentor, and scores that were hidden.
 */

/** A certificate that holds today. For a project, the run behind it has passed. */
export const showableWhere = (now = new Date()) =>
  ({
    revokedAt: null,
    AND: [
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      { OR: [{ kind: { not: "PROJECT" } }, { projectRun: { status: "PASSED" } }] },
    ],
  }) satisfies Prisma.CredentialWhereInput;

const select = (now: Date) =>
  ({
    userId: true,
    slug: true,
    headline: true,
    about: true,
    visibility: true,
    inSearch: true,
    user: { select: { name: true } },
    links: { orderBy: { position: "asc" }, select: { label: true, url: true } },
    items: {
      where: { credential: showableWhere(now) },
      orderBy: { position: "asc" },
      select: {
        workUrl: true,
        credential: {
          select: {
            kind: true,
            title: true,
            verificationCode: true,
            issuedAt: true,
            showScores: true,
            projectRun: { select: { finalScoreBps: true } },
          },
        },
      },
    },
  }) satisfies Prisma.PortfolioProfileSelect;

type Row = Prisma.PortfolioProfileGetPayload<{ select: ReturnType<typeof select> }>;

/** Checked again where it is read: only a web address may become a link. */
const webAddress = (url: string | null) => (url && httpUrlSchema.safeParse(url).success ? url : null);

function view(row: Row) {
  const entries = row.items.map(({ workUrl, credential: c }) => ({
    code: c.verificationCode,
    kind: c.kind,
    title: c.title,
    issuedAt: c.issuedAt,
    result:
      c.kind === "PROJECT" && c.showScores && c.projectRun?.finalScoreBps != null
        ? formatScore(c.projectRun.finalScoreBps)
        : null,
    workUrl: c.kind === "PROJECT" ? webAddress(workUrl) : null,
  }));
  return {
    slug: row.slug,
    name: row.user.name,
    headline: row.headline,
    about: row.about,
    inSearch: row.visibility === "PUBLIC" && row.inSearch,
    links: row.links.filter((link) => webAddress(link.url)),
    projects: entries.filter((e) => e.kind === "PROJECT"),
    certificates: entries.filter((e) => e.kind !== "PROJECT"),
  };
}
export type Portfolio = ReturnType<typeof view>;

const openWhere = {
  visibility: { not: "PRIVATE" },
  hiddenAt: null,
  user: { banned: false, erasedAt: null },
} satisfies Prisma.PortfolioProfileWhereInput;

/** Once a request: the page and what it says about itself read the same answer. */
export const loadPublicPortfolio = cache(async (slug: string): Promise<Portfolio | null> => {
  if (!slugSchema.safeParse(slug).success || !(await portfoliosOn())) return null;
  const row = await db.portfolioProfile.findFirst({
    where: { slug, ...openWhere },
    select: select(new Date()),
  });
  if (!row || !(await hasConsent({ userId: row.userId, purpose: "PORTFOLIO_PUBLIC" }))) return null;
  return view(row);
});

/** The page as others would see it, for its owner, whether or not it is shared. */
export async function previewPortfolio(userId: string): Promise<Portfolio | null> {
  const row = await db.portfolioProfile.findUnique({ where: { userId }, select: select(new Date()) });
  return row && view(row);
}

/** The pages whose owners switched search engines on, for the sitemap. */
export async function portfoliosInSearch(): Promise<Array<{ slug: string; updatedAt: Date }>> {
  if (!(await portfoliosOn())) return [];
  const rows = await db.portfolioProfile.findMany({
    where: { ...openWhere, visibility: "PUBLIC", inSearch: true },
    select: { userId: true, slug: true, updatedAt: true },
    take: 5000,
  });
  const agreed = await consentedUserIds(rows.map((r) => r.userId), "PORTFOLIO_PUBLIC");
  return rows.filter((r) => agreed.has(r.userId)).map(({ slug, updatedAt }) => ({ slug, updatedAt }));
}
