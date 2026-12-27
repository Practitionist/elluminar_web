import { z } from "zod";

import type { ReviewRemovalReason } from "@/generated/prisma/enums";
import { BRAND } from "@/lib/brand";
import { holdsContact } from "@/lib/chat/text";
import { withoutHidden } from "@/lib/names";
import { RETENTION } from "@/lib/retention";
import { holdsInsult, plainText, REVIEW_REMOVAL_REASONS } from "@/lib/reviews/rules";
import { slugSchema } from "@/lib/validation/tenant";
import { httpUrlSchema } from "@/lib/validation/url";

/** The rules of a portfolio that need no database. Read in the browser too. */

export const HEADLINE_MAX = 120;
export const ABOUT_MAX = 2000;
/** The three below are CHECKs in the database as well. */
export const LINKS_MAX = 5;
export const LABEL_MAX = 40;
export const ITEMS_MAX = 50;
const URL_MAX = 500;

/**
 * How long (`givenUpAddresses`) nobody else gets an address that others could open. An old CV or profile still points to it, and its readers
 * would take the next owner for the person they looked for. A year outlives most of those links, and the address holds a
 * name, so it is not kept for good.
 */
export const HOLD_ADDRESS_DAYS = RETENTION.givenUpAddresses.days;
/** So that nobody collects addresses by changing theirs again and again. */
export const HELD_ADDRESSES_MAX = 3;

/** The letters that digits stand for in "e11uminar" or "adm1n". `i` and `l` look the same as 1, so they are one letter here. */
const LOOKS_LIKE: Record<string, string> = { "0": "o", "1": "l", i: "l", "3": "e", "4": "a", "5": "s", "7": "t" };
const fold = (text: string) => text.replace(/[013457i]/g, (c) => LOOKS_LIKE[c]!).replace(/rn/g, "m").replace(/vv/g, "w");
/** The same digits read as letters, for the list of insults, where `i` stays `i`. */
const spelledOut = (text: string) => text.replace(/[013457]/g, (c) => (c === "1" ? "i" : LOOKS_LIKE[c]!));

/** A page with one of these words in its address would look like ours. */
const OURS = ["admin", "administrator", "official", "staff", "support", "helpdesk", "moderator", "grievance", "billing", "security"];
const OURS_FOLDED = new Set(OURS.map(fold));

/** Why an address is refused, in words for the person typing it, or null when it is fine. Its format is `slugSchema`. */
export function addressProblem(slug: string): string | null {
  const joined = slug.replaceAll("-", "");
  if (fold(joined).includes(fold(BRAND.name.toLowerCase())) || slug.split("-").some((word) => OURS_FOLDED.has(fold(word)))) {
    return "This address could be taken for a page of ours. Choose another one.";
  }
  if (/\d{8}/.test(joined)) return "Leave phone numbers and dates of birth out of the address.";
  const words = slug.replaceAll("-", " ");
  if ([words, joined, spelledOut(words), spelledOut(joined)].some(holdsInsult)) return "Choose another address.";
  return null;
}

/** Everyone can read it, so it must not insult anybody or hold a way to call or write to a person. */
function noInsultOrContact(text: string, ctx: z.RefinementCtx) {
  if (holdsInsult(text) || holdsContact(text.normalize("NFKC"))) {
    ctx.addIssue({ code: "custom", message: "Leave out insults, phone numbers and email addresses. Everyone can read this page." });
  }
}

const line = (max: number, min = 0) =>
  z
    .string()
    .max(max * 4)
    .transform((text) => withoutHidden(text).replace(/\s+/g, " ").trim())
    .pipe(plainText(min, max, "Fill in this field."))
    .superRefine(noInsultOrContact);

/** A web address in the form that is stored. One with a user name before the host hides where it leads. */
const linkSchema = httpUrlSchema
  .refine((url) => {
    // Also asked about what is not an address at all, which was refused above.
    if (!URL.canParse(url)) return false;
    const { username, password, hostname } = new URL(url);
    return !username && !password && hostname.includes(".");
  }, "Enter the address of a page that anyone can open.")
  .superRefine(noInsultOrContact)
  .transform((url) => new URL(url).href)
  .refine((url) => url.length <= URL_MAX, `Use a link of at most ${URL_MAX} characters.`);

export const savePortfolioSchema = z.object({
  slug: slugSchema.superRefine((slug, ctx) => {
    const message = addressProblem(slug);
    if (message) ctx.addIssue({ code: "custom", message });
  }),
  headline: line(HEADLINE_MAX),
  about: plainText(0, ABOUT_MAX, "").superRefine(noInsultOrContact),
  links: z
    .array(z.object({ label: line(LABEL_MAX, 1), url: linkSchema }))
    .max(LINKS_MAX, `Use at most ${LINKS_MAX} links.`),
  /** In the order of the page. */
  items: z
    .array(z.object({ credentialId: z.uuid().toLowerCase(), workUrl: linkSchema.or(z.literal("")) }))
    .max(ITEMS_MAX, `Choose at most ${ITEMS_MAX}.`)
    .refine((items) => new Set(items.map((i) => i.credentialId)).size === items.length, "Choose each one once."),
  /** When the page was last saved, as the form was opened. Null for a new one. */
  seen: z.coerce.date().nullable(),
});

/** Why staff hide a page: the reasons for a review that fit a page about its own writer. */
export const HIDING_REASONS = ["INSULT", "PERSONAL_DATA", "ADVERTISING", "UNLAWFUL"] as const satisfies readonly ReviewRemovalReason[];
export const hidingReason = (reason: ReviewRemovalReason) => REVIEW_REMOVAL_REASONS[reason];

/** Staff allow the page as it was on theirs. */
export const allowPortfolioSchema = z.object({ portfolioId: z.uuid(), seen: z.coerce.date() });
/** Hiding does not ask what they saw: a page that keeps changing must be stopped too, and hiding can be undone. */
export const hidePortfolioSchema = z.object({ portfolioId: z.uuid(), reason: z.enum(HIDING_REASONS) });

export const sharePortfolioSchema = z.object({
  visibility: z.enum(["PUBLIC", "UNLISTED", "PRIVATE"]),
  inSearch: z.boolean(),
});

/** An address made of a name, as a first suggestion. Empty when the name has too few Latin letters. */
export function suggestedAddress(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 48)
    .replace(/^-|-$/g, "");
  return slugSchema.safeParse(slug).success && !addressProblem(slug) ? slug : "";
}
