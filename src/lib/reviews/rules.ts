import { z } from "zod";

import type { ProductReviewSource, ReviewRemovalReason } from "@/generated/prisma/enums";
import { holdsContact } from "@/lib/chat/text";
import { sanitizeName, withoutHidden } from "@/lib/names";
import { RETENTION } from "@/lib/retention";

/**
 * The rules of reviews that need no database (docs/decisions/0039-reviews-from-buyers.md). Read in the browser too. In
 * words for everyone: `/how-reviews-work`.
 */

export const REVIEW_MIN = 20;
export const REVIEW_MAX = 2000;
export const ANSWER_MAX = 2000;

/** A third of the course, in the basis points of the progress a student sees. One lesson of three is 3333. */
export const COURSE_REVIEW_FROM_BPS = 3333;
/** Below this only the reviews themselves are shown, no average and no number. */
export const AVERAGE_FROM = 5;
/** How long an earlier text is kept for complaints. */
export const REVIEW_VERSION_DAYS = RETENTION.reviewTexts.days;
/** Days after somebody finished when we ask once by email. */
export const REVIEW_REQUEST_AFTER_DAYS = 7;

export const NAMELESS = "A student";

/** How the reviewer came to it, as the page says it. */
export const SOURCE_TEXT: Record<ProductReviewSource, { COURSE: string; PROJECT: string }> = {
  BOUGHT: { COURSE: "Bought this course", PROJECT: "Bought this project" },
  MEMBERSHIP: { COURSE: "Took part with a membership", PROJECT: "Took part with a membership" },
  ORGANIZATION: { COURSE: "Took part through an organisation", PROJECT: "Took part through an organisation" },
  FREE: { COURSE: "Took part for free", PROJECT: "Took part for free" },
};

/** The only reasons for taking a review down. "Too negative" is not one. Its writer reads the text. */
export const REVIEW_REMOVAL_REASONS: Record<ReviewRemovalReason, string> = {
  INSULT: "It insults or threatens somebody",
  PERSONAL_DATA: "It has personal data, such as a name, a phone number or an address",
  ADVERTISING: "It advertises something",
  NOT_ABOUT_ITEM: "It is not about this course or project",
  UNLAWFUL: "It is against the law, or we were ordered to remove it",
};
export const REVIEW_REASONS = Object.keys(REVIEW_REMOVAL_REASONS) as [
  ReviewRemovalReason,
  ...ReviewRemovalReason[],
];

/** Plain text as it is stored: no hidden characters, no towers of empty lines. */
const tidy = (text: string) => withoutHidden(text).replace(/\n{3,}/g, "\n\n").trim();

/** Counted as the database counts them, so that a letter outside the first plane is one. */
export const plainText = (min: number, max: number, tooShort: string) =>
  z
    .string()
    .max(max * 4)
    .transform(tidy)
    .superRefine((text, ctx) => {
      const { length } = [...text];
      if (length < min) ctx.addIssue({ code: "custom", message: tooShort });
      if (length > max) ctx.addIssue({ code: "custom", message: `Use at most ${max} characters.` });
    });

export const saveReviewSchema = z.object({
  productId: z.uuid(),
  stars: z.number().int().min(1, "Choose 1 to 5 stars.").max(5),
  body: plainText(REVIEW_MIN, REVIEW_MAX, `Write at least ${REVIEW_MIN} characters.`),
  showName: z.boolean(),
  /** Whether the name was shown when the form was opened: a tick that only came along is no new yes. */
  nameWasShown: z.boolean(),
  saysPassed: z.boolean(),
});
export const answerSchema = plainText(2, ANSWER_MAX, "Write your answer.");

// Aimed at a person. A harsh word about the course ("useless", "boring", "a waste") is an opinion and is not here.
const INSULTS = [
  "idiots?",
  "idiotic",
  "morons?",
  "imbeciles?",
  "scumbags?",
  "bastards?",
  "bitch(?:es)?",
  "(?:ass|arse)holes?",
  "dickheads?",
  "(?:mother)?fuck(?:ers?|ing|ed|s)?",
  "whores?",
  "sluts?",
  "retards?",
  "ch(?:u|oo)tiya+s?",
  "madar ?chod",
  "b(?:eh|h)a?e?n ?chod",
  "ga+ndu",
  "harami",
  "kamin[ae]",
  "चूतिया",
  "मादरचोद",
  "(?:भेन|बहन)चोद",
  "गांडू",
  "हरामी",
  "कमीना",
];
const INSULT = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${INSULTS.join("|")})(?![\\p{L}\\p{M}\\p{N}])`, "iu");
/** Whether the text insults somebody. */
export const holdsInsult = (text: string): boolean => INSULT.test(text.normalize("NFKC"));
/** Ten or more digits in a row, of any script, however they are spaced out. */
const LONG_NUMBER = /(?:\p{Nd}[\s().+-]*){10,}/u;

/**
 * Whether staff read the text before anyone else does: it may hold an insult, or a way to reach somebody. It is given the
 * text and nothing else, so it cannot treat a bad review in another way than a good one.
 */
export function needsALook(text: string): boolean {
  const plain = text.normalize("NFKC");
  return holdsInsult(plain) || LONG_NUMBER.test(plain) || holdsContact(plain);
}

/** "Asha M." for Asha Mehta, and "Asha" for someone with one name. */
export function shortName(name: string): string {
  const words = sanitizeName(name, "").split(" ").filter(Boolean);
  const first = words[0];
  if (!first) return NAMELESS;
  const last = words.length > 1 ? words.at(-1)! : "";
  // A letter with its vowel signs is one letter to its reader.
  const [letter] = new Intl.Segmenter("en", { granularity: "grapheme" }).segment(last);
  return letter ? `${first} ${letter.segment.toUpperCase()}.` : first;
}

/** The average with one decimal, or null while there are too few reviews to show one. */
export const averageOf = ({ count, sum }: { count: number; sum: number }): number | null =>
  count < AVERAGE_FROM ? null : Math.round((sum * 10) / count) / 10;
