import { z } from "zod";

import {
  MAX_CRITERIA,
  MAX_INCLUDED_REVIEWS,
  MAX_STEPS,
  MIN_INCLUDED_REVIEWS,
} from "@/lib/learning/project-content";
import { slugSchema } from "@/lib/validation/tenant";

/** A draft may be saved incomplete; `projectGaps` says what it needs before it can be approved. */
export const saveProjectStepsSchema = z.object({
  tenantSlug: slugSchema,
  projectId: z.uuid(),
  /** The set the author was editing, so two windows cannot overwrite each other. */
  stepsVersion: z.number().int().min(1),
  includedReviews: z.number().int().min(MIN_INCLUDED_REVIEWS).max(MAX_INCLUDED_REVIEWS),
  steps: z
    .array(
      z.object({
        title: z.string().trim().min(3).max(140),
        description: z.string().trim().max(4000),
        expectedWeek: z.number().int().min(1).max(52).nullable(),
        isReviewCheckpoint: z.boolean(),
        deliverables: z.array(z.string().trim().min(1).max(140)).max(10),
      }),
    )
    .max(MAX_STEPS),
});

export const saveMarkingGuideSchema = z.object({
  tenantSlug: slugSchema,
  projectId: z.uuid(),
  /** The guide the author was editing. */
  rubricId: z.uuid(),
  criteria: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(140),
        description: z.string().trim().max(2000),
        weightBps: z.number().int().min(1).max(10_000),
        levels: z
          .array(
            z.object({
              label: z.string().trim().min(1).max(80),
              description: z.string().trim().max(1000),
              scoreBps: z.number().int().min(0).max(10_000),
            }),
          )
          .max(6),
      }),
    )
    .max(MAX_CRITERIA),
});
