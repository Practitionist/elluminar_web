import { z } from "zod";

import {
  MAX_UPLOAD_BYTES,
  RESOURCE_MIME_ALLOWLIST,
} from "@/lib/learning/uploads";
import { EMBED_HELP, isAllowedEmbed } from "@/lib/learning/embed-hosts";
import { reviewDecisionSchema } from "@/lib/validation/moderation";
import { personIdSchema, slugSchema } from "@/lib/validation/tenant";
import { optionalHttpUrlSchema } from "@/lib/validation/url";

export const lessonTypeSchema = z.enum([
  "VIDEO",
  "ARTICLE",
  "QUIZ",
  "ASSIGNMENT",
  "CODE_LAB",
  "RESOURCE",
  "EMBED",
]);

export const createCourseSchema = z.object({
  tenantSlug: slugSchema,
  title: z.string().min(3).max(120),
  slug: slugSchema,
  subtitle: z.string().max(200).optional(),
  level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]).default("BEGINNER"),
  categoryId: z.uuid().optional().or(z.literal("")),
});

export const MAX_DESCRIPTION = 20_000;
export const MAX_LESSON_TEXT = 50_000;

export const updateCourseSettingsSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  title: z.string().min(3).max(120),
  subtitle: z.string().max(200).optional(),
  /** Markdown. Left out: as it was. Blank: none. */
  description: z.string().max(MAX_DESCRIPTION).optional().nullable(),
  level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]),
  categoryId: z.uuid().optional().nullable().or(z.literal("")),
  tags: z.array(z.string().min(1).max(30)).max(10).default([]),
  outcomes: z.array(z.string().min(1).max(200)).max(12).default([]),
  prerequisites: z.array(z.string().min(1).max(200)).max(12).default([]),
  language: z.string().min(2).max(10).default("en"),
  visibility: z.enum(["MARKETPLACE", "STUDIO_PAGE_ONLY", "PRIVATE"]),
  selfPacedEnabled: z.boolean(),
  liveEnabled: z.boolean(),
  estimatedHours: z.number().positive().max(1000).optional().nullable(),
  certificateEnabled: z.boolean(),
});

export const setCourseInstructorsSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  /** In the order the names are shown. */
  userIds: z
    .array(personIdSchema)
    .max(10, { message: "Name at most 10 people." })
    .refine((ids) => new Set(ids).size === ids.length, { message: "Name each person once." }),
});

export const courseIdInput = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
});

export const upsertSectionSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  sectionId: z.uuid().optional(),
  title: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
});

/** An EMBED lesson's `body` becomes an iframe `src`: https, and one of the sites the browser is allowed to open. */
export const embedUrlSchema = z
  .string()
  .max(2000)
  .refine(isAllowedEmbed, { error: `This address can't be embedded. ${EMBED_HELP}` });

export const upsertLessonSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  sectionId: z.uuid(),
  lessonId: z.uuid().optional(),
  type: lessonTypeSchema,
  title: z.string().min(1).max(160),
  isFreePreview: z.boolean().default(false),
  releaseAfterDays: z.number().int().min(0).max(730).optional().nullable(),
  durationSec: z.number().int().min(0).optional().nullable(),
  body: z.string().max(MAX_LESSON_TEXT).optional(),
  externalVideoUrl: optionalHttpUrlSchema,
}).superRefine((lesson, ctx) => {
  if (lesson.type !== "EMBED") return;
  const url = embedUrlSchema.safeParse(lesson.body ?? "");
  if (!url.success) {
    ctx.addIssue({ code: "custom", path: ["body"], message: url.error.issues[0]!.message });
  }
});

export const reorderSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  kind: z.enum(["SECTION", "LESSON"]),
  id: z.uuid(),
  direction: z.enum(["UP", "DOWN"]),
});

export const deleteEntitySchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  kind: z.enum(["SECTION", "LESSON"]),
  id: z.uuid(),
});

export const setCoursePriceSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  amountRupees: z.number().min(0).max(1_000_000),
  compareAtRupees: z.number().min(0).max(1_000_000).optional().nullable(),
});

export const upsertCohortSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  cohortId: z.uuid().optional(),
  name: z.string().min(2).max(120),
  slug: slugSchema,
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().optional().nullable(),
  enrollmentClosesAt: z.coerce.date().optional().nullable(),
  capacity: z.number().int().positive().max(100000).optional().nullable(),
  seatPriceRupees: z.number().min(0).max(1_000_000).optional().nullable(),
});

/** The people in the cohort read the reason, so it can't be empty. The lengths are those of the CHECK on cohorts. */
export const cancelCohortSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  cohortId: z.uuid(),
  reason: z.string().trim().min(10, "Write at least a sentence.").max(500),
});

export const submitCourseForReviewSchema = courseIdInput;

export const reviewCourseSchema = z
  .object({
    courseId: z.uuid(),
    /** What staff were looking at. An approval is about exactly this, so any change since refuses it. */
    seen: z.object({
      updatedAt: z.coerce.date(),
      /** The last change to its lessons or names (`ContentChange`), or null without one. */
      changedAt: z.coerce.date().nullable(),
    }),
  })
  .and(reviewDecisionSchema);

// Quiz authoring
export const upsertQuizSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  lessonId: z.uuid(),
  title: z.string().min(1).max(160),
  passPct: z.number().int().min(0).max(100).default(60),
  maxAttempts: z.number().int().min(1).max(20).optional().nullable(),
  timeLimitSec: z.number().int().min(30).max(14400).optional().nullable(),
  drawCount: z.number().int().min(1).max(200).optional().nullable(),
  shuffleQuestions: z.boolean().default(true),
  showAnswers: z
    .enum(["NEVER", "AFTER_ATTEMPT", "AFTER_ALL_ATTEMPTS", "AFTER_CLOSE"])
    .default("AFTER_ATTEMPT"),
});

export const upsertQuizQuestionSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  quizId: z.uuid(),
  questionId: z.uuid().optional(),
  type: z.enum(["SINGLE_CHOICE", "MULTI_CHOICE", "TRUE_FALSE", "SHORT_TEXT"]),
  prompt: z.string().min(1).max(2000),
  options: z.array(z.string().min(1).max(500)).max(8).default([]),
  correctIndexes: z.array(z.number().int().min(0)).default([]),
  correctText: z.string().max(500).optional(),
  points: z.number().int().min(1).max(100).default(1),
  explanation: z.string().max(2000).optional(),
  poolTag: z.string().max(40).optional(),
});

export const deleteQuizQuestionSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  quizId: z.uuid(),
  questionId: z.uuid(),
});

export const upsertAssignmentSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  lessonId: z.uuid(),
  title: z.string().min(1).max(160),
  instructions: z.string().min(1).max(10000),
  gradingType: z.enum(["MANUAL", "AUTO"]).default("MANUAL"),
  maxPoints: z.number().int().min(1).max(1000).default(100),
  submissionKinds: z
    .array(z.enum(["TEXT", "FILE", "REPO_URL", "URL"]))
    .min(1)
    .default(["TEXT"]),
  allowResubmission: z.boolean().default(true),
});

export const requestResourceUploadSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  filename: z.string().min(1).max(255),
  mime: z
    .string()
    .refine((m) => (RESOURCE_MIME_ALLOWLIST as readonly string[]).includes(m), {
      message: "Allowed types: documents (PDF/Office/text), images or ZIP archives.",
    }),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_UPLOAD_BYTES, { message: "Files must be 25 MB or smaller." }),
});

export const attachLessonResourcesSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  lessonId: z.uuid(),
  resources: z
    .array(
      z.object({
        assetId: z.uuid(),
        title: z.string().min(1).max(200),
      }),
    )
    .min(1)
    .max(20),
});

export const removeLessonResourceSchema = z.object({
  tenantSlug: slugSchema,
  courseId: z.uuid(),
  resourceId: z.uuid(),
});
