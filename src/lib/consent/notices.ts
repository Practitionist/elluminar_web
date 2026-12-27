import { BRAND } from "@/lib/brand";
import { RETENTION } from "@/lib/retention";

/**
 * The words people are shown when they confirm their age and accept the legal pages. Each acceptance
 * is recorded against the exact text (`NoticeVersion`), so changing any of it, the date included,
 * publishes a new version at the next acceptance. Change the date when a legal page changes.
 */
export const LEGAL_EFFECTIVE_DATE = "29 December 2026";

export const AGE_QUESTION = "Are you 18 or older?";

export const ACCEPT_STATEMENT = "I accept the Terms of Service and have read the Privacy Policy.";

const shown = (page: string, path: string) =>
  `${AGE_QUESTION} Yes.\n${ACCEPT_STATEMENT}\n${BRAND.name} ${page}, effective ${LEGAL_EFFECTIVE_DATE} (${path}).`;

export const TERMS_NOTICE = shown("Terms of Service", "/terms");
export const PRIVACY_NOTICE = shown("Privacy Policy", "/privacy");

/** Shown when someone answers no at sign-up. */
export const UNDER_AGE_MESSAGE = `Thank you for telling us. ${BRAND.name} is only for people aged 18 and over for now, so we can't create an account. Nothing you typed has been saved, and you're welcome to come back later.`;

/** Shown at the gate when someone who already has an account answers no. */
export const UNDER_AGE_ACCOUNT_MESSAGE = `Thank you for telling us. ${BRAND.name} is only for people aged 18 and over for now. We can delete this account, with your name and email address. We don't record your answer.`;

export const ACCOUNT_REMOVED_MESSAGE = "Your account has been deleted and you're signed out.";

export const ACCOUNT_KEPT_MESSAGE = `You're signed out. This account holds records we have to keep, so to have it removed, write to us on the Complaints page. It is linked at the bottom of our home page.`;

/** A mentor's own choice, off until they turn it on. Kept word for word with each answer. */
export const MENTOR_NAME_NOTICE =
  "Show my name on the credentials of students I passed. Anyone who has a credential's link or code can then see that I gave the final marking. My email address and what I wrote to the student are never shown. I can turn this off at any time, and my name then disappears from all of them.";

/** An instructor's or author's own choice, off until they turn it on. Kept word for word with each answer. */
export const CONTENT_NAME_NOTICE =
  "Show my name on the public pages of the courses I teach and the projects I wrote, for every studio I work with. Anyone can open these pages, and search engines can list them. Only my name is shown, never my email address or picture. A course stops showing my name when I leave its studio. A project I wrote keeps showing it, because I wrote it. I can turn this off at any time, and my name then disappears from all of these pages.";

/**
 * DRAFT, waiting for the owner. Beside the box on the form of a review, off until ticked. Kept word for word with each
 * answer.
 */
export const REVIEW_NAME_NOTICE =
  "Show my first name and the first letter of my last name, for example \u201cAsha M.\u201d, with this review and with every other review where I tick this. Anyone can open these pages, and search engines can list them. Nothing else about me is shown. Without a tick the review says \u201cA student\u201d. I can take the tick away at any time, and my name then disappears from the review.";

/**
 * DRAFT, waiting for the owner. Beside the button that shares a portfolio. Kept word for word with each answer.
 */
export const PORTFOLIO_NOTICE =
  "Show my portfolio page to anyone who opens its address: my name, the headline, text and links I wrote, and the projects and certificates I chose, with my links to the work and the date of each. A project also shows my result, unless I hid my scores. Each of them links to its own public page, which names who issued it. The page never shows my email address, my phone number, my mentor's name, or a college or company, unless a title I chose or a text I wrote names it. Search engines are asked not to list the page unless I switch that on. I can hide the page at any time. It is then gone from this site at once, but a search engine or another person can still have a copy.";

/** How long a recording of a class stays after its cohort has ended. Part of what students agree to. */
export const RECORDING_KEEP_DAYS = RETENTION.classRecordings.days;

/**
 * DRAFT, waiting for the owner. Shown before joining a class that is recorded, and kept word for word with each answer.
 * Nobody sees it while the switch `class-recordings` is off (`src/lib/learning/recording-rules.ts`).
 */
export const CLASS_RECORDING_NOTICE = `This class is recorded in the meeting app, so that students of your cohort can watch it again. If you speak, turn on your camera or write in the chat, the recording can show your voice, picture, name and messages. Only students of your cohort, the studio's team and ${BRAND.name} staff can watch it. It is deleted ${RECORDING_KEEP_DAYS} days after your cohort ends. You can say no and still join: keep your camera and microphone off, don't write in the chat, and enter the meeting under a name that isn't yours. If you say yes, you can take it back at any time in your account under Consent. The recording is then hidden until the studio has cut you out or checked that you are not in it. For questions or a complaint, use our Complaints page.`;

export const ACCEPT_REQUIRED_MESSAGE = "Please accept the Terms of Service to continue.";
