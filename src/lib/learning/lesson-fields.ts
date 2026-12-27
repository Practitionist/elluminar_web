/**
 * Which persisted Lesson fields are meaningful for which LessonType.
 *
 * Pure predicates with no db/storage imports, so authoring rules are
 * unit-testable without a database (same shape as `uploads.ts`).
 */

import type { LessonType } from "@/generated/prisma/client";

/**
 * VIDEO is the only type that renders a player: the learner page reads
 * `videoAssetId` behind `type === "VIDEO"`, so an asset attached to an ARTICLE,
 * QUIZ, RESOURCE, … is dead data no surface will ever show.
 *
 * Returning `null` rather than `undefined` for the other types is deliberate —
 * on an update the field must be *written*, so retyping a lesson away from
 * VIDEO clears the stale id instead of leaving it orphaned on the row.
 */
export function videoAssetIdForLessonType(
  type: LessonType,
  videoAssetId: string | null | undefined,
): string | null {
  return type === "VIDEO" ? (videoAssetId ?? null) : null;
}

/**
 * What a visitor can open as a free preview. A quiz and an assignment need an account to answer, and code labs don't
 * exist yet.
 */
/** Code labs can't be opened yet, so no lesson becomes one. One that is one already stays editable. */
export const mayBeType = (type: LessonType, current?: LessonType) => type !== "CODE_LAB" || current === "CODE_LAB";

const PREVIEW_TYPES: LessonType[] = ["VIDEO", "ARTICLE", "RESOURCE", "EMBED"];

export const opensAsPreview = (lesson: { type: LessonType; isFreePreview: boolean }) =>
  lesson.isFreePreview && PREVIEW_TYPES.includes(lesson.type);

/**
 * `body` holds article text for ARTICLE and the iframe URL for EMBED; every
 * other type renders neither, so the stale value is cleared (`null`) when a
 * lesson is retyped. For ARTICLE `undefined` leaves the stored text alone and
 * an empty string clears it. EMBED's URL is validated in `upsertLessonSchema`.
 */
export function lessonBodyForType(
  type: LessonType,
  body: string | null | undefined,
): string | null | undefined {
  if (type === "EMBED") return body || null;
  if (type === "ARTICLE") return body === undefined ? undefined : body || null;
  return null;
}
