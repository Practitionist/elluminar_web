import { z } from "zod";

/**
 * Learner entitlements, read from the typed `SubscriptionPlan` columns by
 * `learnerEntitlementsFromPlan`. The schema supplies the free-tier defaults.
 */
export const learnerEntitlementsSchema = z.object({
  /** Full self-paced library access (Learn tier and above). */
  libraryAccess: z.boolean().default(false),
  /** Live cohort access level. */
  cohortAccess: z.enum(["NONE", "REPLAY", "INCLUDED", "PRIORITY"]).default("NONE"),
  /** Discount on Capstone-tier projects at checkout. */
  capstoneDiscountBps: z.number().int().min(0).max(10000).default(0),
  /** Small discount on all à la carte purchases. */
  alaCarteDiscountBps: z.number().int().min(0).max(10000).default(0),
  /** Sprint project credits granted per month (Mentor tier). */
  sprintCreditsPerMonth: z.number().int().min(0).default(0),
  /** Flagship project credits granted per year (Career tier; FeatureFlag-gated until Flagship ships). */
  flagshipCreditsPerYear: z.number().int().min(0).default(0),
  /** Jump the mentor-matching queue. */
  priorityMentorMatching: z.boolean().default(false),
  /** Visible in the hiring-partner talent pool (with user consent). */
  hiringVisibility: z.boolean().default(false),
  /** Placement-support intake (Career tier). */
  placementSupport: z.boolean().default(false),
  portfolioTier: z.enum(["BASIC", "VERIFIED"]).default("BASIC"),
});

export type LearnerEntitlements = z.infer<typeof learnerEntitlementsSchema>;

/** Creator-audience plan entitlements (CREATOR_PRO). */
export const creatorEntitlementsSchema = z.object({
  commissionBps: z.number().int().min(0).max(10000),
  prioritySupport: z.boolean().default(false),
});

export type CreatorEntitlements = z.infer<typeof creatorEntitlementsSchema>;

export const FREE_TIER_ENTITLEMENTS: LearnerEntitlements = learnerEntitlementsSchema.parse({});

type LearnerPlanColumns = LearnerEntitlements;

/** Maps the typed `SubscriptionPlan` columns onto the learner entitlements. */
export function learnerEntitlementsFromPlan(plan: LearnerPlanColumns): LearnerEntitlements {
  return learnerEntitlementsSchema.parse({
    libraryAccess: plan.libraryAccess,
    cohortAccess: plan.cohortAccess,
    capstoneDiscountBps: plan.capstoneDiscountBps,
    alaCarteDiscountBps: plan.alaCarteDiscountBps,
    sprintCreditsPerMonth: plan.sprintCreditsPerMonth,
    flagshipCreditsPerYear: plan.flagshipCreditsPerYear,
    priorityMentorMatching: plan.priorityMentorMatching,
    hiringVisibility: plan.hiringVisibility,
    placementSupport: plan.placementSupport,
    portfolioTier: plan.portfolioTier,
  });
}

/** Maps the typed `SubscriptionPlan` columns onto creator entitlements; null when the plan has none. */
export function creatorEntitlementsFromPlan(plan: {
  creatorCommissionBps: number | null;
  creatorPrioritySupport: boolean;
}): CreatorEntitlements | null {
  if (plan.creatorCommissionBps == null) return null;
  return creatorEntitlementsSchema.parse({
    commissionBps: plan.creatorCommissionBps,
    prioritySupport: plan.creatorPrioritySupport,
  });
}
