import { z } from "zod";

import { slugSchema } from "@/lib/validation/tenant";
import {
  CAPTION_LANGUAGES,
  isWebVtt,
  MAX_CAPTION_CHARS,
  videoFileProblem,
} from "@/lib/video/limits";

export const videoFileSchema = z
  .object({
    sizeBytes: z.number().int(),
    /** As read in the browser; null when it could not read it. */
    durationSec: z.number().nonnegative().nullable(),
  })
  .superRefine((file, ctx) => {
    const problem = videoFileProblem({ size: file.sizeBytes, durationSec: file.durationSec });
    if (problem) ctx.addIssue({ code: "custom", path: ["sizeBytes"], message: problem });
  });

export const lessonVideoSchema = z.object({ tenantSlug: slugSchema, lessonId: z.uuid() });

export const startLessonVideoSchema = lessonVideoSchema.extend({ file: videoFileSchema });

const languageSchema = z.enum(
  Object.keys(CAPTION_LANGUAGES) as [
    keyof typeof CAPTION_LANGUAGES,
    ...(keyof typeof CAPTION_LANGUAGES)[],
  ],
);

export const uploadCaptionsSchema = lessonVideoSchema.extend({
  language: languageSchema,
  vtt: z
    .string()
    .max(MAX_CAPTION_CHARS, { message: "This caption file is too large." })
    .refine(isWebVtt, { message: "Choose a WebVTT caption file (.vtt)." }),
});

export const removeCaptionsSchema = lessonVideoSchema.extend({ language: z.string().min(2).max(20) });

export const videoLimitsSchema = z.object({
  videoStudioMinutes: z.number().int().min(1).max(1_000_000),
  videoMonthlyMinutes: z.number().int().min(1).max(100_000_000),
});
