/**
 * How long data is kept that is deleted on a timer: all times stand here and nowhere else. The daily job
 * (`src/lib/maintenance.ts`) reads them. The list for people, with what stays for ever and why, is in
 * docs/start-here/06-security.md, "How long data is kept"; a unit test compares the two.
 */

type Retention = {
  days: number;
  /**
   * AGREED: in the wording of the privacy page that the owner approved as a draft on 27 December 2026.
   * PROPOSAL: the owner still has to say yes. The lawyer has confirmed neither kind yet (issue #40).
   */
  confirmed: "AGREED" | "PROPOSAL";
  /** What the days are counted from. */
  from: string;
};

export const RETENTION = {
  /** IP address and browser behind an audit row. The row itself stays. */
  auditAddresses: { days: 90, confirmed: "AGREED", from: "the action" },
  outboxEmails: { days: 30, confirmed: "AGREED", from: "the time the email was for" },
  /** Messages to a browser. Longer than a reminder can come up again. */
  browserMessages: { days: 7, confirmed: "PROPOSAL", from: "the time the message was for" },
  /** A person has 2 years to go to a consumer commission (Consumer Protection Act 2019, section 69). */
  complaints: { days: 2 * 365, confirmed: "AGREED", from: "the answer" },
  spamComplaints: { days: 90, confirmed: "AGREED", from: "closing it" },
  /** Longer than a card payment is usually disputed. The row, its number and its result stay. */
  paymentMessages: { days: 180, confirmed: "PROPOSAL", from: "the day it was handled" },
  /** The college can make the report again. */
  reportFiles: { days: 30, confirmed: "PROPOSAL", from: "the day it was made" },
  notices: { days: 365, confirmed: "PROPOSAL", from: "the notice" },
  /** What a review said before it was changed, and a review its writer deleted. The page about reviews names the number. */
  reviewTexts: { days: 90, confirmed: "PROPOSAL", from: "the change" },
  /** Who waits for a course or project ("Notify me"), with an account or an address alone. */
  waitingAddresses: { days: 365, confirmed: "PROPOSAL", from: "asking for the message" },
  unconfirmedAddresses: { days: 3, confirmed: "PROPOSAL", from: "typing the address" },
  /** A day later and not at once, because the day's limits are counted from the rows. */
  finishedWaiting: { days: 1, confirmed: "PROPOSAL", from: "the message, or the no" },
  /** A portfolio address that others could open. An old CV still leads to it, and the next owner is another person. */
  givenUpAddresses: { days: 365, confirmed: "PROPOSAL", from: "giving it up" },
  chats: { days: 365, confirmed: "PROPOSAL", from: "the day the chat closed" },
  /** Rows without text: they only prove that an event was handled. */
  chatEvents: { days: 30, confirmed: "PROPOSAL", from: "its arrival" },
  /** Part of what students agree to before a recorded class (`CLASS_RECORDING_NOTICE`). */
  classRecordings: { days: 90, confirmed: "PROPOSAL", from: "the end of the cohort" },
  unfinishedUploads: { days: 1, confirmed: "PROPOSAL", from: "the start of the upload" },
} as const satisfies Record<string, Retention>;

const DAY_MS = 86_400_000;

/** What is older than this has had its time. */
export const keptSince = (what: keyof typeof RETENTION, now: Date): Date =>
  new Date(now.getTime() - RETENTION[what].days * DAY_MS);
