import { z } from "zod";

/**
 * Learner entitlements, read from the typed `SubscriptionPlan` columns by
 * `learnerEntitlementsFromPlan`. The schema supplies the free-tier defaults.
 */
export const learnerEntitlementsSchema = z.object({
  /** Full self-paced library access (Learn tier and above). */
  libraryAccess: z.boolean().default(false),
  /** Discount on Capstone-tier projects at checkout. */
  capstoneDiscountBps: z.number().int().min(0).max(10000).default(0),
  /** Small discount on all à la carte purchases. */
  alaCarteDiscountBps: z.number().int().min(0).max(10000).default(0),
  /** Sprint project credits granted per month (Mentor tier). */
  sprintCreditsPerMonth: z.number().int().min(0).default(0),
  /** Flagship project credits granted per year (Career tier; FeatureFlag-gated until Flagship ships). */
  flagshipCreditsPerYear: z.number().int().min(0).default(0),
});

export type LearnerEntitlements = z.infer<typeof learnerEntitlementsSchema>;

export const FREE_TIER_ENTITLEMENTS: LearnerEntitlements = learnerEntitlementsSchema.parse({});

type LearnerPlanColumns = LearnerEntitlements;

/** Maps the typed `SubscriptionPlan` columns onto the learner entitlements. */
export function learnerEntitlementsFromPlan(plan: LearnerPlanColumns): LearnerEntitlements {
  return learnerEntitlementsSchema.parse({
    libraryAccess: plan.libraryAccess,
    capstoneDiscountBps: plan.capstoneDiscountBps,
    alaCarteDiscountBps: plan.alaCarteDiscountBps,
    sprintCreditsPerMonth: plan.sprintCreditsPerMonth,
    flagshipCreditsPerYear: plan.flagshipCreditsPerYear,
  });
}
