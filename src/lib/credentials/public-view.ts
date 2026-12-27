import "server-only";

import { cache } from "react";

import { isPublicItem } from "@/lib/catalog-visibility";
import { hasConsent } from "@/lib/consent";
import { issuerLine } from "@/lib/credentials/issuer-line";
import { REFUND_REVOKE_REASON } from "@/lib/credentials/revoke";
import { db } from "@/lib/db";
import { formatScore, levelReached } from "@/lib/learning/marking";
import { currentVerdictWhere } from "@/lib/learning/verdict";

/**
 * Everything a public page may show about a credential, and nothing else: the pages read only this.
 * The link is unlisted, but anyone who has it can open it.
 *
 * - The holder chooses whether the scores are shown (`Credential.showScores`).
 * - The mentor's name needs the mentor's own consent (`MENTOR_NAME_PUBLIC`), which can be withdrawn.
 * - Left out on purpose: what the mentor wrote, email addresses, the student's work, earlier attempts,
 *   and how many reviews the run used, because more than the usual number tells of a failed one.
 * - A revoked credential shows that it is revoked, not why, except that a refund is named as one so
 *   that it does not read as misconduct.
 */

const BRIEF_MAX = 280;

/** The start of a brief, cut between words. */
export function shortBrief(brief: string): string {
  const text = (brief.trim().split(/\n\s*\n/)[0] ?? "").replace(/\s+/g, " ");
  if (text.length <= BRIEF_MAX) return text;
  const cut = text.slice(0, BRIEF_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), BRIEF_MAX / 2)).trimEnd()}…`;
}

export type PublicCredential = NonNullable<Awaited<ReturnType<typeof loadPublicCredential>>>;

/** Once a request: the page and what it says about itself read the same answer. */
export const loadPublicCredential = cache(async (code: string) => {
  const credential = await db.credential.findUnique({
    where: { verificationCode: code.trim().toUpperCase() },
    select: {
      verificationCode: true,
      kind: true,
      holderName: true,
      user: { select: { erasedAt: true } },
      title: true,
      issuerName: true,
      coBrandPartnerName: true,
      grade: true,
      showScores: true,
      issuedAt: true,
      revokedAt: true,
      revokeReason: true,
      projectRun: {
        select: {
          projectVersion: { select: { brief: true, includedReviews: true } },
          project: {
            select: {
              product: { select: { status: true, visibility: true } },
              organization: { select: { status: true, sellStatus: true } },
            },
          },
          projectReviews: {
            where: { decision: "PASS", ...currentVerdictWhere("MENTOR_FINAL") },
            take: 1,
            select: {
              completedAt: true,
              overallScoreBps: true,
              reviewerId: true,
              reviewer: { select: { name: true, erasedAt: true } },
              rubricScores: {
                orderBy: { rubricCriterion: { position: "asc" } },
                select: {
                  scoreBps: true,
                  rubricCriterion: {
                    select: {
                      id: true,
                      name: true,
                      weightBps: true,
                      levels: { select: { label: true, scoreBps: true } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!credential) return null;

  const base = {
    code: credential.verificationCode,
    kind: credential.kind,
    // The copy made at issue outlives the account, so an erased holder is not named from it.
    holderName: credential.user.erasedAt ? "Name removed" : credential.holderName,
    title: credential.title,
    issuerName: credential.issuerName,
    issuer: issuerLine(credential.issuerName, credential.coBrandPartnerName),
    issuedAt: credential.issuedAt,
  };
  if (credential.revokedAt) {
    return {
      ...base,
      revoked: {
        at: credential.revokedAt,
        refunded: credential.revokeReason === REFUND_REVOKE_REASON,
      },
      grade: null,
      project: null,
    };
  }

  const run = credential.projectRun;
  if (credential.kind !== "PROJECT" || !run) {
    return { ...base, revoked: null, grade: credential.grade, project: null };
  }

  const verdict = run.projectReviews[0];
  const showScores = credential.showScores;
  const mayName =
    verdict?.reviewerId && !verdict.reviewer?.erasedAt
      ? await hasConsent({ userId: verdict.reviewerId, purpose: "MENTOR_NAME_PUBLIC" })
      : false;
  const overall =
    verdict?.overallScoreBps != null ? formatScore(verdict.overallScoreBps) : credential.grade;
  return {
    ...base,
    revoked: null,
    grade: showScores ? overall : null,
    project: {
      // Only while the project's own page, which shows the brief, is open to anyone with its link.
      brief:
        run.project.product.status === "PUBLISHED" &&
        isPublicItem({ ...run.project, visibility: run.project.product.visibility })
          ? shortBrief(run.projectVersion.brief)
          : "",
      includedReviews: run.projectVersion.includedReviews,
      markedAt: verdict?.completedAt ?? null,
      mentorName: mayName ? (verdict?.reviewer?.name ?? null) : null,
      scoresHidden: !showScores,
      // A credential from before scores were kept has none.
      criteria: (verdict?.rubricScores ?? []).map(({ scoreBps, rubricCriterion: c }) => ({
        id: c.id,
        name: c.name,
        weightBps: c.weightBps,
        score: showScores
          ? {
              percent: formatScore(scoreBps),
              level: levelReached(c.levels, scoreBps)?.label ?? null,
            }
          : null,
      })),
    },
  };
});
