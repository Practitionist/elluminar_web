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
