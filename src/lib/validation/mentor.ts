import { z } from "zod";

/** Why a mentor leaves a run. A fixed list, because the audit log is permanent and free text can name people. */
export const MENTOR_CHANGE_REASONS = {
  UNAVAILABLE: "Unavailable or left",
  UNRESPONSIVE: "Not responding",
  LEARNER_REQUEST: "Student asked for a change",
  CONFLICT_OF_INTEREST: "Conflict of interest",
  OTHER: "Other",
} as const;

export type MentorChangeReason = keyof typeof MENTOR_CHANGE_REASONS;

export const mentorChangeReasonSchema = z.enum(
  Object.keys(MENTOR_CHANGE_REASONS) as [MentorChangeReason, ...MentorChangeReason[]],
);
