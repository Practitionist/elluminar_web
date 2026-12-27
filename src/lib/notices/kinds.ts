import type { NoticeChannel } from "@/generated/prisma/enums";
import { BRAND } from "@/lib/brand";
import type { Patience } from "@/lib/notices/quiet-hours";

/**
 * Every kind of notice and email we send, and whether a person can switch it off. A notice or email without a kind from
 * here does not compile: `notify` takes an `AppKind`, `sendEmail` an `EmailKind`. Codes, money, results and decisions
 * always arrive. Read in the browser too, so it holds no secrets.
 */

/**
 * always: cannot be switched off. choice: on until the person switches it off. consent: off until the person agreed
 * (`MARKETING_EMAIL`). opt-in: off until the person switches it on. null: we send no such thing this way.
 */
export type Rule = "always" | "choice" | "consent" | "opt-in" | null;

/** Two runs of the sweep: a message that waited still goes out in time. */
const IN_TIME = 30;

export type Kind = {
  /** What the account page and the page behind an email's link call it. */
  label: string;
  /** Why it cannot be switched off. Shown to the person; missing only where everything can be. */
  why?: string;
  app: Exclude<Rule, "consent" | "opt-in">;
  email: Rule;
  /**
   * In a browser where the person allowed our messages; without one, nothing is sent. Null for money, rights and codes: a
   * message can be read on a locked screen. What it says: `src/lib/browser-messages/words.ts`.
   */
  browser: "choice" | null;
  /**
   * In quiet hours, and for somebody who wants one email a day: `now` never waits; the others wait until the morning, unless
   * fewer than `leaves` minutes of their use would be left then. Those go out at once, also at night. No kind goes out
   * before the quiet hours instead: nothing is known of a message before it is due, and near a class later is better.
   */
  quiet: Patience;
  /** What its reader has just asked for goes out at once all the same. `REMINDER_EMAILS` and `sendEmail` say when. */
  atOnceWhenAsked?: true;
  /** Reaches a banned person too: their money and their rights go on. Nothing reaches an erased one. */
  evenBanned?: true;
  /** Shown only to people who can open this area. */
  area?: "mentor" | "studio" | "admin";
};

export const NOTICE_KINDS = {
  "sign-in": {
    label: "Codes and changes to your sign-in",
    why: "You need them to get in, and to notice when somebody else tries.",
    app: null,
    email: "always",
    browser: null,
    // The person waits for the code, or must notice a stranger.
    quiet: "now",
  },
  payment: {
    label: "Orders, receipts, invoices, refunds and failed payments",
    why: "They are your record of what you paid and what you got back.",
    app: "always",
    email: "always",
    browser: null,
    // A buyer waits for the receipt. A refund takes days anyway.
    quiet: { leaves: IN_TIME },
    atOnceWhenAsked: true,
    evenBanned: true,
  },
  result: {
    label: "Results of live defenses, final markings and appeals",
    why: "The time to appeal runs from them.",
    app: "always",
    email: "always",
    browser: "choice",
    // There are 14 days to appeal.
    quiet: { leaves: IN_TIME },
  },
  review: {
    label: "Reviews of your steps and assignments, and certificates",
    why: "You need them to go on.",
    app: "always",
    email: null,
    browser: "choice",
    // Nobody works on it at night.
    quiet: { leaves: IN_TIME },
  },
  "project-change": {
    label: "Your project or access changes, or your work is late",
    why: "They say what you have to do now, and by when.",
    app: "always",
    email: "always",
    browser: "choice",
    // What there is to do takes longer than a night.
    quiet: { leaves: IN_TIME },
  },
  "class-change": {
    label: "A class, kickoff or live defense is set, moved or cancelled",
    why: "The notice on this site stays, because without it you could come at the wrong time.",
    app: "always",
    // Only about one that is a day away or less (`src/lib/class-changes.ts`).
    email: "choice",
    browser: "choice",
    // A class today or tomorrow morning: four hours after 08:00 is noon.
    quiet: { leaves: 4 * 60 },
  },
  "cohort-change": {
    label: "Your cohort is moved or cancelled",
    why: "You need the new date, and to know what you can do about your money.",
    app: "always",
    email: "always",
    browser: "choice",
    // As for a class, counted to the next moment somebody would come for (`src/lib/learning/cohort-notices.ts`). With none
    // near, a new date or a refund can wait for the morning.
    quiet: { leaves: 4 * 60 },
  },
  "class-reminder": {
    label: "Reminder before a class, kickoff or live defense",
    app: null,
    email: "choice",
    browser: "choice",
    // A class within the hour does not wait. One at 08:30 is told at 07:15, not at 08:00 with everybody else.
    quiet: { leaves: 60 },
  },
  "due-soon": {
    label: "A due date is coming near",
    why: "The notice on this site stays, so that no date passes without a word.",
    app: "always",
    email: "choice",
    browser: "choice",
    // The day is long, and its email can go out until 09:00 the next day.
    quiet: { leaves: IN_TIME },
  },
  "chat-message": {
    label: "New chat messages",
    app: "choice",
    email: "choice",
    browser: "choice",
    // An answer in the morning is soon enough.
    quiet: { leaves: IN_TIME },
  },
  "discussion-reply": {
    label: "Replies to your questions",
    app: "choice",
    email: null,
    browser: "choice",
    // As above.
    quiet: { leaves: IN_TIME },
  },
  application: {
    label: "The answer to your application",
    why: "You asked for it, and it says what you can do here.",
    app: "always",
    email: "always",
    browser: "choice",
    // It took days, and there is nothing to do about it at night.
    quiet: { leaves: IN_TIME },
  },
  invitation: {
    label: "Invitation from a college, company or studio",
    why: "Only you can answer it, and it comes only when they send it.",
    app: null,
    email: "always",
    browser: null,
    // Whoever invites sees at once whether it went out, and often says "look in your mailbox".
    quiet: "now",
  },
  "invitation-reminder": {
    label: "Reminder of an invitation you have not answered",
    app: null,
    email: "choice",
    browser: null,
    // It comes days after the invitation.
    quiet: { leaves: IN_TIME },
  },
  "review-request": {
    label: "One question after you finish a course or project: will you review it?",
    app: null,
    email: "choice",
    browser: null,
    // Nothing depends on it.
    quiet: { leaves: IN_TIME },
  },
  "notify-me": {
    label: "The one message you asked for, when a course or project opens",
    app: null,
    email: "choice",
    browser: null,
    // Whoever has just typed an address waits for the question. The message about the course does not hurry.
    quiet: { leaves: IN_TIME },
    atOnceWhenAsked: true,
  },
  case: {
    label: "Your complaints, requests about your data, and what we removed",
    why: "You need to know what we decided and what you can do about it.",
    app: "always",
    email: "always",
    browser: null,
    // Answers about a right, some with a legal limit in hours.
    quiet: "now",
    evenBanned: true,
  },
  "mentor-work": {
    label: "Your work as a mentor",
    why: "A student is waiting for you.",
    app: "always",
    email: null,
    browser: "choice",
    // A review has days.
    quiet: { leaves: IN_TIME },
    area: "mentor",
  },
  studio: {
    label: "Decisions about your courses and projects, and about your name on them",
    why: "They say what the public can see, and what you can do about it.",
    app: "always",
    email: null,
    browser: "choice",
    // The decision is made; nothing gets worse by the morning.
    quiet: { leaves: IN_TIME },
    area: "studio",
  },
  teaching: {
    label: "New questions and homework in your courses",
    app: "choice",
    // One a day for each course, for who asks for it.
    email: "opt-in",
    browser: "choice",
    // Students know that a teacher sleeps.
    quiet: { leaves: IN_TIME },
    area: "studio",
  },
  staff: {
    label: `Work for the ${BRAND.name} team`,
    why: "Somebody has to act on it.",
    app: "always",
    email: "always",
    browser: null,
    // Takedowns and failures: somebody has to act.
    quiet: "now",
    area: "admin",
  },
  news: {
    label: "News and offers",
    app: null,
    email: "consent",
    browser: null,
    // Never urgent.
    quiet: { leaves: IN_TIME },
  },
  "daily-summary": {
    label: "One email a day for everything that can wait",
    app: null,
    email: "opt-in",
    browser: null,
    // It is made for the morning. A second try after a failure still keeps the quiet hours.
    quiet: { leaves: IN_TIME },
  },
} as const satisfies Record<string, Kind>;

export type NoticeKind = keyof typeof NOTICE_KINDS;
type WithRule<Channel extends "app" | "email" | "browser", R extends Rule> = {
  [K in NoticeKind]: (typeof NOTICE_KINDS)[K][Channel] extends R ? K : never;
}[NoticeKind];

/** What `notify` can write. */
export type AppKind = WithRule<"app", "always" | "choice">;
/** Email that always arrives. */
export type FixedEmailKind = WithRule<"email", "always">;
/** Email that can be stopped, and so must carry a link that does it. */
export type StoppableEmailKind = WithRule<"email", "choice" | "consent" | "opt-in">;
/** What a browser can be told. */
export type BrowserKind = WithRule<"browser", "choice">;
export type EmailKind = FixedEmailKind | StoppableEmailKind;

export const isNoticeKind = (kind: string): kind is NoticeKind => Object.hasOwn(NOTICE_KINDS, kind);

const WAY = { APP: "app", EMAIL: "email", BROWSER: "browser" } as const satisfies Record<NoticeChannel, string>;

export const isBrowserKind = (kind: string): kind is BrowserKind =>
  isNoticeKind(kind) && NOTICE_KINDS[kind].browser !== null;

export const ruleOf = (kind: NoticeKind, channel: NoticeChannel): Rule =>
  NOTICE_KINDS[kind][WAY[channel]];

/** How a kind waits. Something its reader has just asked for doesn't, where the kind says so. */
export function patienceOf(kind: NoticeKind, asked = false): Patience {
  const { quiet, atOnceWhenAsked } = { atOnceWhenAsked: false, ...NOTICE_KINDS[kind] };
  return asked && atOnceWhenAsked ? "now" : quiet;
}

export const reachesBanned = (kind: NoticeKind): boolean => "evenBanned" in NOTICE_KINDS[kind];

export const isStoppableEmail = (kind: NoticeKind): kind is StoppableEmailKind => {
  const rule = ruleOf(kind, "EMAIL");
  return rule === "choice" || rule === "consent" || rule === "opt-in";
};

/** Whether a person gets a kind one way. A stored choice about what cannot be switched off counts for nothing. */
export function isOn(rule: Rule, person: { stored?: boolean; agreed: boolean }): boolean {
  switch (rule) {
    case "always":
      return true;
    case "choice":
      return person.stored ?? true;
    case "opt-in":
      return person.stored ?? false;
    case "consent":
      return person.agreed;
    case null:
      return false;
  }
}
