import type { ConsentDecision, ConsentPurpose } from "@/generated/prisma/enums";

/** One answer, as stored in `ConsentRecord`. */
export type ConsentAnswer = { decision: ConsentDecision; recordedAt: Date };

/**
 * Whether a person's latest answer is a yes. Records are never edited, so the newest one counts; of
 * two in the same millisecond, a no counts.
 */
export function isConsentGranted(answers: ConsentAnswer[]): boolean {
  const newest = Math.max(...answers.map((a) => a.recordedAt.getTime()));
  const latest = answers.filter((a) => a.recordedAt.getTime() === newest);
  return latest.length > 0 && latest.every((a) => a.decision === "GRANTED");
}

/**
 * Recording is agreed to for one session at a time, and what a college or company can see is read
 * for one organization at a time; every other purpose is for the account.
 */
export function assertConsentScope(
  purpose: ConsentPurpose,
  liveSessionId: string | null,
  organizationId: string | null = null,
) {
  if ((purpose === "ORGANIZATION_ACCESS") !== (organizationId !== null)) {
    throw new Error(
      purpose === "ORGANIZATION_ACCESS"
        ? "this answer names the organization it is about"
        : `${purpose} consent is not given per organization`,
    );
  }
  if ((purpose === "SESSION_RECORDING") !== (liveSessionId !== null)) {
    throw new Error(
      purpose === "SESSION_RECORDING"
        ? "recording consent names the live session it is for"
        : `${purpose} consent is not given per session`,
    );
  }
}
