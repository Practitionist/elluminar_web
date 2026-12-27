/**
 * What an author can put in a project, and what it still needs before staff can approve it. Shared by
 * the studio page and the actions, so both say the same.
 */

/** A first review, then the final marking. */
export const MIN_INCLUDED_REVIEWS = 2;
/** `projects_included_reviews_range` in the database says the same. */
export const MAX_INCLUDED_REVIEWS = 10;
export const MAX_STEPS = 20;
export const MAX_CRITERIA = 12;

/** The last review of a project is always the final marking; the others are for its steps. */
export const stepReviewsOf = (includedReviews: number) => includedReviews - 1;

/** What a buyer reads about the reviews in the price. */
export function includedReviewsText(includedReviews: number): string {
  const forSteps = stepReviewsOf(includedReviews);
  return `Includes ${includedReviews} mentor reviews: ${forSteps} on your steps, then the final marking.`;
}

const percent = (bps: number) => `${bps / 100}%`;

/** What is missing before this project can be sent for approval, in words for its author. */
export function projectGaps(project: {
  includedReviews: number;
  steps: Array<{ isReviewCheckpoint: boolean }>;
  criteria: Array<{ weightBps: number }>;
}): string[] {
  const gaps: string[] = [];
  const reviewed = project.steps.filter((s) => s.isReviewCheckpoint).length;
  const forSteps = stepReviewsOf(project.includedReviews);
  if (project.steps.length === 0) gaps.push("Add at least one step.");
  else if (reviewed === 0) gaps.push("Choose at least one step for a mentor to review.");
  else if (reviewed > forSteps) {
    gaps.push(
      `You chose ${reviewed} steps for a mentor to review, but ${project.includedReviews} mentor reviews leave ${forSteps} for the steps, because the last one is the final marking. Include more reviews, or make some of these steps self-checks.`,
    );
  }
  const total = project.criteria.reduce((sum, c) => sum + c.weightBps, 0);
  if (project.criteria.length === 0) {
    gaps.push("Add at least one criterion to the marking guide.");
  } else if (total !== 10_000) {
    const off = percent(Math.abs(10_000 - total));
    gaps.push(
      `The weights in the marking guide add up to ${percent(total)}. They must add up to exactly 100%, so ${total < 10_000 ? `add ${off}` : `take away ${off}`}.`,
    );
  }
  return gaps;
}

type VersionContent = {
  brief: string;
  includedReviews: number;
  steps: Array<{
    title: string;
    description: string;
    deliverables: string[];
    expectedWeek: number | null;
    isReviewCheckpoint: boolean;
  }>;
  rubric: {
    criteria: Array<{
      name: string;
      description: string | null;
      weightBps: number;
      levels: Array<{ label: string; description: string | null; scoreBps: number }>;
    }>;
  };
};

/** What a new version changes, in words for the staff who read it. */
export function versionChanges(before: VersionContent, after: VersionContent): string[] {
  const steps = (v: VersionContent) =>
    v.steps.map((s) => [s.title, s.description, s.deliverables, s.expectedWeek, s.isReviewCheckpoint]);
  const guide = (v: VersionContent) =>
    v.rubric.criteria.map((c) => [
      c.name,
      c.description,
      c.weightBps,
      c.levels.map((l) => [l.label, l.description, l.scoreBps]),
    ]);
  const differ = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  const changes: string[] = [];
  if (before.includedReviews !== after.includedReviews) {
    changes.push(`Mentor reviews: ${after.includedReviews} instead of ${before.includedReviews}`);
  }
  if (before.brief !== after.brief) changes.push("The brief");
  if (differ(steps(before), steps(after))) {
    const known = new Set(steps(before).map((s) => JSON.stringify(s)));
    const touched = after.steps.filter((_, i) => !known.has(JSON.stringify(steps(after)[i])));
    const kept = new Set(after.steps.map((s) => s.title));
    const gone = before.steps.filter((s) => !kept.has(s.title));
    if (touched.length > 0) {
      changes.push(`Steps new or changed: ${touched.map((s) => s.title).join(", ")}`);
    }
    if (gone.length > 0) changes.push(`Steps removed: ${gone.map((s) => s.title).join(", ")}`);
    if (touched.length === 0 && gone.length === 0) changes.push("The order or number of the steps");
  }
  if (differ(guide(before), guide(after))) changes.push("The marking guide");
  return changes;
}
