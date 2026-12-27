/**
 * Marking work against a run's guide. Shared by the mentor's form and the server, which alone decides
 * the overall result. A criterion without a score is missing, never zero.
 */

type Criterion = { id: string; name: string; weightBps: number };
export type CriterionScore = { rubricCriterionId: string; scoreBps: number };

/** The weighted result in basis points, or null while a criterion has no score. */
export function overallScoreBps(
  criteria: Array<Pick<Criterion, "id" | "weightBps">>,
  scores: CriterionScore[],
): number | null {
  const scoreOf = new Map(scores.map((s) => [s.rubricCriterionId, s.scoreBps]));
  let weights = 0;
  let sum = 0;
  for (const c of criteria) {
    const score = scoreOf.get(c.id);
    if (score === undefined) return null;
    weights += c.weightBps;
    sum += c.weightBps * score;
  }
  // An approved guide adds up to 100%; dividing by the total keeps any other one fair.
  return weights > 0 ? Math.round(sum / weights) : null;
}

/** Why these scores are not a complete final marking, in words for the mentor, or null. */
export function markingGaps(criteria: Criterion[], scores: CriterionScore[]): string | null {
  if (overallScoreBps(criteria, criteria.map((c) => ({ rubricCriterionId: c.id, scoreBps: 0 }))) === null) {
    return "This project's marking guide is empty, so the work can't be marked. Contact our team.";
  }
  const ids = new Set(criteria.map((c) => c.id));
  if (scores.some((s) => !ids.has(s.rubricCriterionId))) {
    return "One of the scores is for a criterion that isn't in this project's marking guide.";
  }
  const scored = new Set(scores.map((s) => s.rubricCriterionId));
  if (scored.size !== scores.length) return "A criterion was scored twice.";
  const missing = criteria.filter((c) => !scored.has(c.id));
  return missing.length > 0
    ? `Give every criterion a score. Missing: ${missing.map((c) => c.name).join(", ")}.`
    : null;
}

/** The highest level of the criterion that the score reaches, or null when it reaches none. */
export function levelReached<L extends { scoreBps: number }>(
  levels: L[],
  scoreBps: number,
): L | null {
  return levels
    .filter((l) => l.scoreBps <= scoreBps)
    .reduce<L | null>((best, l) => (best && best.scoreBps >= l.scoreBps ? best : l), null);
}

export const formatScore = (scoreBps: number) => `${Math.round(scoreBps / 100)}%`;

/** Which hand-ins a finished review was about, in one line, or null when none are on record. */
export function reviewedWorkText(
  work: Array<{ stepSubmission: { attemptNo: number; projectStep: { title: string; position: number } } }>,
): string | null {
  if (work.length === 0) return null;
  const handIns = work
    .map((w) => w.stepSubmission)
    .sort((a, b) => a.projectStep.position - b.projectStep.position)
    .map((s) => `${s.projectStep.title} (attempt ${s.attemptNo})`);
  return `Work reviewed: ${handIns.join(", ")}.`;
}
