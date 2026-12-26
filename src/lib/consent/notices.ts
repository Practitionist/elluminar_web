import { BRAND } from "@/lib/brand";

/**
 * The words people are shown when they confirm their age and accept the legal pages. Each acceptance
 * is recorded against the exact text (`NoticeVersion`), so changing any of it, the date included,
 * publishes a new version at the next acceptance. Change the date when a legal page changes.
 */
export const LEGAL_EFFECTIVE_DATE = "26 December 2026";

export const AGE_QUESTION = "Are you 18 or older?";

export const ACCEPT_STATEMENT = "I accept the Terms of Service and have read the Privacy Policy.";

const shown = (page: string, path: string) =>
  `${AGE_QUESTION} Yes.\n${ACCEPT_STATEMENT}\n${BRAND.name} ${page}, effective ${LEGAL_EFFECTIVE_DATE} (${path}).`;

export const TERMS_NOTICE = shown("Terms of Service", "/terms");
export const PRIVACY_NOTICE = shown("Privacy Policy", "/privacy");

/** Shown when someone answers no at sign-up. */
export const UNDER_AGE_MESSAGE = `Thank you for telling us. ${BRAND.name} is only for people aged 18 and over for now, so we can't create an account. Nothing you typed has been saved, and you're welcome to come back later.`;

/** Shown when someone who already has an account answers no. */
export const UNDER_AGE_ACCOUNT_MESSAGE = `Thank you for telling us. ${BRAND.name} is only for people aged 18 and over for now, so this account can't be used. We haven't recorded your answer. To have the account removed, write to ${BRAND.grievanceEmail}.`;

export const ACCEPT_REQUIRED_MESSAGE = "Please accept the Terms of Service to continue.";
