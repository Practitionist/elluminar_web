import type { PrivacyBlocker, PrivacyRequestKind, PrivacyRequestStatus } from "@/generated/prisma/enums";
import { RETENTION } from "@/lib/retention";

/**
 * DRAFT, waiting for the owner and the lawyer: every word here is read by a person before or after they ask for their data or
 * for the erasure of their account. Nobody sees the two forms while the switch `privacy-requests` at /admin/flags is off
 * (`src/lib/privacy/requests.ts`). What each sentence promises is in `src/lib/privacy/personal-data.ts`: change both together.
 */

/** How long an erasure waits, so that a mistake or a stolen session can be stopped. */
export const ERASE_WAIT_DAYS = 7;

export const REQUEST_KINDS: Record<PrivacyRequestKind, string> = {
  EXPORT: "A copy of their data",
  CORRECT: "A correction",
  ERASE: "Erasure of the account",
};

export const REQUEST_STATUS: Record<PrivacyRequestStatus, string> = {
  WAITING_PERIOD: "waiting, can be stopped",
  OPEN: "open",
  BLOCKED: "something must end first",
  DONE: "done",
  WITHDRAWN: "stopped by the person",
  REFUSED: "refused",
};

/** What must end first, and what the person can do about it. */
export const BLOCKER_TEXT: Record<PrivacyBlocker, string> = {
  OPEN_PAYMENT: "A payment you started can still arrive. This ends by itself within two days.",
  OPEN_REFUND: "A refund to you is not finished. We finish it first, so that you get your money.",
  OPEN_DISPUTE: "Your bank is looking into a payment you made to us. We need the details until it has decided.",
  OPEN_COMPLAINT: "A complaint of yours, or a report about a chat you wrote in, is not answered yet.",
  RUNNING_PROJECT:
    "You have a project that is not finished, or an appeal that is not decided. Finish it or ask for your money back, or write to us on the complaints page and we stop it.",
  MENTOR_WORK: "You are the mentor of a project that is not finished. Ask us to give it to another mentor.",
  MENTOR_FEES: "We still owe you fees for reviews you gave, or a payout to you is being prepared. We pay you first.",
  ONLY_OWNER:
    "You are the only owner of an organisation. Make somebody else an owner first, on its Team page, or write to us on the complaints page to close it.",
  STAFF_ACCOUNT: "This is a staff account. Another administrator must take the staff role away first.",
};

/** What goes. */
export const ERASED = [
  "Your name, email address, phone number and picture.",
  "Your password, your Google link and every signed-in device. You are signed out everywhere.",
  "The work and files you handed in, and what your teachers wrote about your homework.",
  "What you wrote in chats, questions, replies and appeals.",
  "Your reviews, unless you choose below to keep them without your name, and what they said before you changed them.",
  "Your entries under “Notify me”, also those of your address alone.",
  "Your notices, your cart, your portfolio page and what you wrote about yourself as a mentor.",
  "Your membership and your access. What is left of a paid membership or course is lost and not paid back.",
] as const;

/** What stays, and why. */
export const KEPT = [
  "Orders and invoices, with the name and address printed on them. Tax and company law makes us keep them for at least 8 years.",
  "What you agreed to and when, with a number instead of your name, so that we can prove it.",
  "Marks and results, without your name. What a mentor wrote in a final marking stays as it is.",
  "Your certificates stay valid and say “Name removed”, unless you ask us to delete them too.",
  "If a college or company paid for you, its own record keeps your name and email address as they were on the day you left it.",
  `A closed complaint keeps its text until ${RETENTION.complaints.days / 365} years after we answered it, without your name and address.`,
  `Some traces run out by themselves: the text of old payment messages after ${RETENTION.paymentMessages.days} days, the internet address behind an action after ${RETENTION.auditAddresses.days} days, and our backups.`,
] as const;

export const REMOVE_CERTIFICATES = "Delete my certificates too. Nobody can check them any more, and we can't bring them back.";
/** What happens to the reviews. The first is chosen from the start. */
export const REVIEW_CHOICE = {
  question: "What should happen to your reviews of courses and projects?",
  delete: "Delete them, with what the studio answered.",
  keep: "Keep them without my name. Everyone can go on reading them, and the text stays exactly as I wrote it. If it says who I am, I should change it first. Afterwards nobody can change or delete it for me.",
} as const;
export const UNDERSTOOD = "I understand that this can't be undone once it has happened.";

/** How staff made sure who is asking, for somebody who can't sign in. Only the key is stored, in the audit log. */
export const IDENTITY_CHECKS = {
  MAILBOX: "They answered an email that we sent to the address of the account",
  ORDER: "They named an order, its date and its amount",
  PHONE: "We called the phone number in the account",
  ORGANISATION: "Their college or company confirmed it",
} as const;
export type IdentityCheck = keyof typeof IDENTITY_CHECKS;

/** Short, because the link gives everything about a person to whoever has it. Staff can send another one. */
export const COPY_LINK_HOURS = 48;

/** The link to the copy for somebody who can't sign in, and the two pages behind it. */
export const COPY_LINK = {
  subject: "Your copy of your data",
  button: "Download my data",
  lines: (ends: string, url: string) => [
    "You asked for a copy of your data and can't sign in, so you get it with this link. We have checked that it was you who asked.",
    `The link works once and until ${ends}: ${url}`,
    "Whoever has the link can get the file, so don't forward this email. The file has everything we hold about you. Keep it in a safe place.",
    "If you didn't ask for this, don't use the link, and write to us on the complaints page.",
  ],
  title: "Your copy of your data",
  page: "The button downloads one file with everything we hold about you. It works once, so do it on a device of your own.",
  endedTitle: "This link has ended",
  ended:
    "It was used, its time is over, or it is not whole. If you don't have your copy yet, write to us and say that the link has ended. We send you a new one.",
} as const;

/** The person reads these in their account and in an email. No personal data: they stay for good. */
export const OUTCOME = {
  copyMade: "The person downloaded a copy of their data.",
  copyByLink: "The copy was downloaded with the link we sent to the address of the account.",
  erased:
    "Erased: name, contact, sign-in, hand-ins, messages and files, also at our suppliers. Reviews were deleted or kept without the name, as the person chose. Certificates stay valid without the name. Kept by law: orders, invoices, the books, consent answers and the log of actions.",
  erasedWithCertificates:
    "Erased: name, contact, sign-in, hand-ins, messages, files and certificates, also at our suppliers. Reviews were deleted or kept without the name, as the person chose. Kept by law: orders, invoices, the books, consent answers and the log of actions.",
} as const;

/** What stands where the person's words or name were. */
export const GONE = {
  name: "Deleted account",
  certificateName: "Name removed",
  question: "Deleted question",
  words: "The person who wrote this has deleted their account.",
  mentorHeadline: "Former mentor",
} as const;

/** The top of the file. */
export const COPY_NOTE =
  "This is everything elluminar holds that you gave us or that is about you. Names of other people, notes of our staff and passwords are left out. Links to files work for one hour.";
