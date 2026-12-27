import { z } from "zod";

/**
 * Names people type for themselves and their organisations. They are placed in email
 * sent from our domain, so they must not carry a link, markup or hidden characters.
 * Any script is accepted.
 */

export const MAX_PERSON_NAME = 100;
export const MAX_ORG_NAME = 80;

// Control, bidirectional-override and other invisible characters. ZWNJ and ZWJ are
// kept: Indic and Persian names are spelled with them.
const HIDDEN = /(?![\u200C\u200D])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/gu;
const ANGLE_BRACKETS = /[<>]/g;
// Words that people write a full stop straight after ("Dr.Rao", "St.John", "Pvt.Ltd").
const ABBREVIATIONS =
  "adv|assoc|asst|bro|capt|ch|cmdr|co|col|cpt|dr|er|fr|gen|hon|inc|jr|km|kum|lt|ltd|maj|md|messrs|mohd|mr|mrs|ms|mt|muhd|mx|pt|prof|pvt|rev|sgt|shri|smt|sr|sri|st|ven";
// The other scripts' country endings that Indian registries and the largest others offer.
const NATIVE_ENDINGS =
  "भारत|भारतम्|भारोत|ভারত|ভাৰত|ଭାରତ|ਭਾਰਤ|ભારત|இந்தியா|భారత్|ಭಾರತ|ഭാരതം|بھارت|بارت|ڀارت|中国|中國|рф";
// What mail clients turn into a link. There are over a thousand top-level domains and new ones every
// year, so a bare domain is recognised by its shape: a word of two or more characters, a full stop
// and a Latin word with no space between. Initials ("A.P.J.Abdul"), the abbreviations above and
// software names ("Node.js") have that shape without being addresses. The endings listed one by one
// are refused after an abbreviation too ("dr.com").
const LINK = new RegExp(
  [
    String.raw`\p{L}+:\/\/\S*`,
    String.raw`(?<![\p{L}\p{N}\p{M}])www\.\S*`,
    String.raw`(?<![\p{L}\p{N}\p{M}])[\p{L}\p{N}\p{M}-]+\.(?:com|net|org)(?![\p{L}\p{N}\p{M}])`,
    String.raw`(?<![\p{L}\p{N}\p{M}])[\p{L}\p{N}\p{M}-]{2,}\.(?:in|co|io|ai|app|dev|info|biz|xyz|me|ly|gg|link|site|online|shop|store|club|top|live|page|tech|edu|gov|us|uk|ru|cn|eu)(?![\p{L}\p{N}\p{M}])`,
    String.raw`(?<![\p{L}\p{N}\p{M}])(?!(?:${ABBREVIATIONS})\.)[\p{L}\p{N}\p{M}-]{2,}\.(?!js(?![a-z]))(?:[a-z]{2,24}|xn--[a-z0-9-]+|${NATIVE_ENDINGS})(?![\p{L}\p{N}\p{M}])`,
    String.raw`[\p{L}\p{N}\p{M}-]+\.\p{L}{2,}\/\S*`,
  ].join("|"),
  "giu",
);

const has = (pattern: RegExp, text: string) => text.search(pattern) !== -1;

/** Text of several lines without characters that nobody can see, such as one that turns the direction of the line around. */
export const withoutHidden = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\t/g, " ").replace(HIDDEN, ""))
    .join("\n");

/** Normal form for storing: composed characters, single spaces, no outer spaces. */
function tidy(name: string): string {
  return name.normalize("NFC").replace(/\p{Zs}+/gu, " ").trim();
}

/** Why a name is refused, in words for the person typing it, or null when it is fine. */
export function nameProblem(raw: string, maxLength = MAX_PERSON_NAME): string | null {
  const name = tidy(raw);
  if (!name) return "Enter a name.";
  if ([...name].length > maxLength) return `Use at most ${maxLength} characters for the name.`;
  if (has(HIDDEN, name)) return "The name contains hidden characters. Type it again without them.";
  if (has(ANGLE_BRACKETS, name)) return "Names can't contain < or >.";
  // NFKC folds look-alikes such as a full-width dot.
  if (has(LINK, name.normalize("NFKC"))) return "Names can't contain web or email addresses. After a full stop, add a space.";
  return null;
}

/**
 * Makes a name safe instead of refusing it: for names we did not ask for (a Google
 * profile) and for rows stored before `nameProblem` applied.
 */
export function sanitizeName(raw: string, fallback: string, maxLength = MAX_PERSON_NAME): string {
  let name = raw.replace(/[\r\n\t]+/g, " ").replace(HIDDEN, "").replace(ANGLE_BRACKETS, "");
  // Repeated, because in "login.bank.finance" the first match stops at "login.bank". Every round
  // takes out a separator, so it ends.
  while (has(LINK, name.normalize("NFKC"))) {
    name = name.normalize("NFKC").replace(LINK, (link) => link.replace(/[.:/]+/g, " "));
  }
  return [...tidy(name)].slice(0, maxLength).join("").trim() || fallback;
}

/** A title somebody typed (a course, a project, a cohort), made safe to put in an email. */
export const titleForEmail = (title: string) => sanitizeName(title, "(untitled)", 200);

/** An organisation's display name. */
export const organizationNameSchema = z
  .string()
  .transform(tidy)
  .superRefine((name, ctx) => {
    const problem =
      [...name].length === 1 ? "Give it a name of at least 2 characters." : nameProblem(name, MAX_ORG_NAME);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });
