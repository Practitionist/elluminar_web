import type { MentorStatus } from "@/generated/prisma/enums";

/** What staff can decide about a mentor and what the mentor is told. Read in the browser too, so it holds no secrets. */

export const MENTOR_LEVELS = ["ASSOCIATE", "SENIOR", "PRINCIPAL"] as const;
export const MENTOR_REASON_MAX = 1000;
/** Students at once. Only a guard against a slip of the finger. */
export const MENTOR_LIMIT_MAX = 50;

/** So that another sentence can follow it. */
export const asSentence = (text: string) => text.trim().replace(/[^.!?…]$/, "$&.");

/** Each decision, and the states it can be taken in. An erased mentor (EXITED) is in none of them. */
const MENTOR_DECISIONS = {
  ACTIVE: ["APPLIED", "IN_REVIEW", "PAUSED", "SUSPENDED"],
  PAUSED: ["ACTIVE"],
  SUSPENDED: ["ACTIVE", "PAUSED"],
  REFUSED: ["APPLIED", "IN_REVIEW"],
  /** A refused one is looked at again. */
  IN_REVIEW: ["REFUSED"],
} as const satisfies Partial<Record<MentorStatus, readonly MentorStatus[]>>;

export type MentorDecision = keyof typeof MENTOR_DECISIONS;
export const MENTOR_DECISION_CODES = Object.keys(MENTOR_DECISIONS) as [MentorDecision, ...MentorDecision[]];

export const mayDecide = (status: MentorStatus, decision: MentorDecision): boolean =>
  (MENTOR_DECISIONS[decision] as readonly MentorStatus[]).includes(status);

export const FEES_STAY = "Your fees for the reviews you completed are not affected.";

/** To somebody who was refused, in the notice and the email. */
export const HOW_TO_OBJECT =
  "If you don't agree, or something has changed, write to us through the contact page, and we look at it again.";

/** The notice for a decision taken while the mentor was in `before`. DRAFT, waiting for the owner. */
export function mentorDecisionNotice(before: MentorStatus, decision: MentorDecision, reason: string | null) {
  switch (decision) {
    case "ACTIVE":
      return before === "PAUSED" || before === "SUSPENDED"
        ? { title: "You can take new projects again", body: "Your mentor access is open. New projects come to your mentor desk." }
        : {
            title: "You're approved as a mentor 🎉",
            body: "Your mentor workspace is live — assignments will start flowing.",
          };
    case "PAUSED":
      return {
        title: "You get no new projects for now",
        body: `We paused you as a mentor. You keep the students you have, so please finish with them as planned. ${FEES_STAY}`,
      };
    case "SUSPENDED":
      return {
        title: "Your mentor access is suspended",
        body: `${reason ? `The reason: ${reason} ` : ""}Your projects are moving to other mentors. ${FEES_STAY} If you don't agree, write to us through the contact page.`,
      };
    case "REFUSED":
      return {
        title: "Your mentor application was not approved",
        body: `The reason: ${reason} ${HOW_TO_OBJECT}`,
      };
    case "IN_REVIEW":
      return {
        title: "We're looking at your mentor application again",
        body: "You get a notice here once it is decided.",
      };
  }
}
