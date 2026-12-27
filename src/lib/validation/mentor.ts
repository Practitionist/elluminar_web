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

/** What can be reported about a kickoff whose time has come. */
export const KICKOFF_OUTCOMES = {
  HELD: "The kickoff was held",
  STUDENT_ABSENT: "The student did not come",
  MENTOR_ABSENT: "The mentor did not come",
} as const;

export type KickoffOutcome = keyof typeof KICKOFF_OUTCOMES;

/** What can be reported about a live defense whose time has come. How it went is the mentor's to record. */
export const DEFENSE_OUTCOMES = {
  HELD: "The live defense was held",
  STUDENT_ABSENT: "The student did not come",
  MENTOR_ABSENT: "The mentor did not come",
} as const satisfies Record<KickoffOutcome, string>;

export const kickoffOutcomeSchema = z.enum(
  Object.keys(KICKOFF_OUTCOMES) as [KickoffOutcome, ...KickoffOutcome[]],
);
