import "server-only";

import { hasConsent } from "@/lib/consent";
import { issuerLine } from "@/lib/credentials/issuer-line";
import { db } from "@/lib/db";
import { showableWhere } from "@/lib/portfolio/public-view";

/** What the owner's editor needs: the page as it was saved, and every certificate they could show. */
export async function loadOwnPortfolio(userId: string) {
  const [profile, credentials, agreed] = await Promise.all([
    db.portfolioProfile.findUnique({
      where: { userId },
      include: {
        links: { orderBy: { position: "asc" }, select: { label: true, url: true } },
        items: { orderBy: { position: "asc" }, select: { credentialId: true, workUrl: true } },
      },
    }),
    db.credential.findMany({
      where: { userId, ...showableWhere() },
      orderBy: { issuedAt: "desc" },
      select: {
        id: true,
        kind: true,
        title: true,
        issuerName: true,
        coBrandPartnerName: true,
        verificationCode: true,
        issuedAt: true,
      },
    }),
    hasConsent({ userId, purpose: "PORTFOLIO_PUBLIC" }),
  ]);
  return {
    profile: profile && {
      ...profile,
      // What others get. Without a yes on record they get nothing.
      visibility: agreed ? profile.visibility : ("PRIVATE" as const),
    },
    credentials: credentials.map(({ issuerName, coBrandPartnerName, ...c }) => ({
      ...c,
      issuer: issuerLine(issuerName, coBrandPartnerName),
    })),
  };
}
export type OwnCredential = Awaited<ReturnType<typeof loadOwnPortfolio>>["credentials"][number];
