import { z } from "zod";

import {
  MAX_UPLOAD_BYTES,
  SUBMISSION_MIME_ALLOWLIST,
} from "@/lib/learning/uploads";
import { optionalHttpUrlSchema } from "@/lib/validation/url";

export const submitAssignmentSchema = z.object({
  courseId: z.uuid(),
  lessonId: z.uuid(),
  text: z.string().max(20000).optional(),
  repoUrl: optionalHttpUrlSchema,
  url: optionalHttpUrlSchema,
  mediaAssetIds: z.array(z.uuid()).max(5).optional(),
});

export const requestSubmissionUploadSchema = z.object({
  courseId: z.uuid(),
  lessonId: z.uuid(),
  filename: z.string().min(1).max(255),
  mime: z
    .string()
    .refine((m) => (SUBMISSION_MIME_ALLOWLIST as readonly string[]).includes(m), {
      message: "Allowed file types: PDF, PNG, JPG, WEBP or ZIP.",
    }),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_UPLOAD_BYTES, { message: "Files must be 25 MB or smaller." }),
});

export const finalizeSubmissionUploadSchema = z.object({
  assetId: z.uuid(),
});

/** Bucket-agnostic finalize input, shared by submission and resource uploads. */
export const finalizeUploadSchema = z.object({
  assetId: z.uuid(),
});

export const requestMilestoneUploadSchema = z.object({
  projectInstanceId: z.uuid(),
  filename: z.string().min(1).max(255),
  mime: z
    .string()
    .refine((m) => (SUBMISSION_MIME_ALLOWLIST as readonly string[]).includes(m), {
      message: "Allowed: PDF, images, ZIP, Office documents or plain text.",
    }),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_UPLOAD_BYTES, { message: "Files must be 25 MB or smaller." }),
});

/** Longest short answer a quiz takes. */
export const QUIZ_TEXT_MAX = 2000;

/** Answers by question id: option indexes for choice questions, text for short answers. */
export const quizAttemptAnswersSchema = z.object({
  attemptId: z.uuid(),
  answers: z.record(
    z.string(),
    z.union([z.number(), z.array(z.number()).max(100), z.string().max(QUIZ_TEXT_MAX)]),
  ),
});
