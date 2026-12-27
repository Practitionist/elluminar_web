import { z } from "zod";

export const REASON_MIN = 10;
export const REASON_MAX = 2000;

/** What the studio reads: why something was sent back or taken off sale. */
export const reasonSchema = z
  .string()
  .trim()
  .min(REASON_MIN, { message: "Say why, in a sentence the studio can act on." })
  .max(REASON_MAX);

/** Staff approve, or send back with a reason. */
export const reviewDecisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("PUBLISHED") }),
  z.object({ decision: z.literal("DRAFT"), reason: reasonSchema }),
]);

export const takeOfflineSchema = z.object({
  itemType: z.enum(["COURSE", "PROJECT"]),
  itemId: z.uuid(),
  reason: reasonSchema,
});

export const markChangeSeenSchema = z.object({
  changeId: z.uuid(),
  /** What staff had in front of them: a change made since then stays on the list. */
  lastChangedAt: z.coerce.date(),
});

/** Why a question or reply is removed, in the words of the content removal rule. The author reads the text. */
export const REMOVAL_REASONS = {
  PRIVATE_PICTURE: "It has a private or sexual picture of a person",
  IMPERSONATION: "It pretends to be another person or organisation",
  SOMEONE_ELSES_WORK: "It uses someone else's work without the right to",
  AGAINST_THE_LAW: "It is against the law, or we were ordered to remove it",
  PERSONAL_DATA: "It has personal data of someone who did not agree to that",
  HARASSMENT_OR_FRAUD: "It is harassment, hate, a threat or fraud",
} as const;

export type RemovalReason = keyof typeof REMOVAL_REASONS;
const removalReasonSchema = z.enum(Object.keys(REMOVAL_REASONS) as [RemovalReason, ...RemovalReason[]]);

export const removeDiscussionSchema = z.object({
  /** The question that opens a discussion, with everything under it, or one reply. */
  what: z.enum(["THREAD", "POST"]),
  id: z.uuid(),
  reason: removalReasonSchema,
});

/** The last part of a pasted link names the item; anything else is part of a title. */
export function searchTerm(q: string): string {
  const typed = q.trim();
  if (!typed.includes("/")) return typed;
  const path = typed.split(/[?#]/)[0]!;
  return path.split("/").filter(Boolean).at(-1) ?? "";
}

/** The state of a course that staff review: its own words and settings, and the last change to its lessons or names. */
export type Revision = { updatedAt: Date; changedAt: Date | null };

/** For the page's address, so that opening another lesson keeps the revision the review started with. */
export const revisionKey = ({ updatedAt, changedAt }: Revision) =>
  `${updatedAt.getTime()}-${changedAt?.getTime() ?? 0}`;

/** Null for anything that is not a revision, which starts the review anew. */
export function parseRevision(key: unknown): Revision | null {
  const [, updatedAt, changedAt] = (typeof key === "string" && /^(\d{1,15})-(\d{1,15})$/.exec(key)) || [];
  if (!updatedAt || !changedAt) return null;
  return { updatedAt: new Date(Number(updatedAt)), changedAt: changedAt === "0" ? null : new Date(Number(changedAt)) };
}
