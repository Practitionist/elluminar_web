import type { NoticeChannel } from "@/generated/prisma/enums";
import { BRAND } from "@/lib/brand";

/**
 * Every kind of notice and email we send, and whether a person can switch it off. A notice or email without a kind from
 * here does not compile: `notify` takes an `AppKind`, `sendEmail` an `EmailKind`. Codes, money, results and decisions
 * always arrive. Read in the browser too, so it holds no secrets.
 */

/**
 * always: cannot be switched off. choice: on until the person switches it off. consent: off until the person agreed
 * (`MARKETING_EMAIL`). null: we send no such thing this way.
 */
export type Rule = "always" | "choice" | "consent" | null;

type Kind = {
  /** What the account page and the page behind an email's link call it. */
  label: string;
  /** Why it cannot be switched off. Shown to the person; missing only where everything can be. */
  why?: string;
  app: Exclude<Rule, "consent">;
  email: Rule;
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
  },
  payment: {
    label: "Orders, receipts, invoices, refunds and failed payments",
    why: "They are your record of what you paid and what you got back.",
    app: "always",
    email: "always",
    evenBanned: true,
  },
  result: {
    label: "Results of live defenses, final markings and appeals",
    why: "The time to appeal runs from them.",
    app: "always",
    email: "always",
  },
  review: {
    label: "Reviews of your steps and assignments, and certificates",
    why: "You need them to go on.",
    app: "always",
    email: null,
  },
  "project-change": {
    label: "Your project or access changes, or your work is late",
    why: "They say what you have to do now, and by when.",
    app: "always",
    email: "always",
  },
  "class-change": {
    label: "A class, kickoff or live defense is set, moved or cancelled",
    why: "Without them you could come at the wrong time.",
    app: "always",
    email: null,
  },
  "cohort-change": {
    label: "Your cohort is moved or cancelled",
    why: "You need the new date, and to know what you can do about your money.",
    app: "always",
    email: "always",
  },
  "class-reminder": {
    label: "Reminder before a class, kickoff or live defense",
    app: null,
    email: "choice",
  },
  "due-soon": {
    label: "A due date is coming near",
    why: "The notice on this site stays, so that no date passes without a word.",
    app: "always",
    email: "choice",
  },
  "chat-message": { label: "New chat messages", app: "choice", email: "choice" },
  "discussion-reply": { label: "Replies to your questions", app: "choice", email: null },
  invitation: {
    label: "Invitation from a college, company or studio",
    why: "Only you can answer it, and it comes only when they send it.",
    app: null,
    email: "always",
  },
  "invitation-reminder": {
    label: "Reminder of an invitation you have not answered",
    app: null,
    email: "choice",
  },
  "review-request": {
    label: "One question after you finish a course or project: will you review it?",
    app: null,
    email: "choice",
  },
  "notify-me": {
    label: "The one message you asked for, when a course or project opens",
    app: null,
    email: "choice",
  },
  case: {
    label: "Your complaints, requests about your data, and what we removed",
    why: "You need to know what we decided and what you can do about it.",
    app: "always",
    email: "always",
    evenBanned: true,
  },
  "mentor-work": {
    label: "Your work as a mentor",
    why: "A student is waiting for you.",
    app: "always",
    email: null,
    area: "mentor",
  },
  studio: {
    label: "Decisions about your courses and projects, and about your name on them",
    why: "They say what the public can see, and what you can do about it.",
    app: "always",
    email: null,
    area: "studio",
  },
  staff: {
    label: `Work for the ${BRAND.name} team`,
    why: "Somebody has to act on it.",
    app: "always",
    email: "always",
    area: "admin",
  },
  news: { label: "News and offers", app: null, email: "consent" },
} as const satisfies Record<string, Kind>;

export type NoticeKind = keyof typeof NOTICE_KINDS;
type WithRule<Channel extends "app" | "email", R extends Rule> = {
  [K in NoticeKind]: (typeof NOTICE_KINDS)[K][Channel] extends R ? K : never;
}[NoticeKind];

/** What `notify` can write. */
export type AppKind = WithRule<"app", "always" | "choice">;
/** Email that always arrives. */
export type FixedEmailKind = WithRule<"email", "always">;
/** Email that can be stopped, and so must carry a link that does it. */
export type StoppableEmailKind = WithRule<"email", "choice" | "consent">;
export type EmailKind = FixedEmailKind | StoppableEmailKind;

export const isNoticeKind = (kind: string): kind is NoticeKind => Object.hasOwn(NOTICE_KINDS, kind);

export const ruleOf = (kind: NoticeKind, channel: NoticeChannel): Rule =>
  NOTICE_KINDS[kind][channel === "APP" ? "app" : "email"];

export const reachesBanned = (kind: NoticeKind): boolean => "evenBanned" in NOTICE_KINDS[kind];

export const isStoppableEmail = (kind: NoticeKind): kind is StoppableEmailKind => {
  const rule = ruleOf(kind, "EMAIL");
  return rule === "choice" || rule === "consent";
};

/** Whether a person gets a kind one way. A stored choice about what cannot be switched off counts for nothing. */
export function isOn(rule: Rule, person: { stored?: boolean; agreed: boolean }): boolean {
  switch (rule) {
    case "always":
      return true;
    case "choice":
      return person.stored ?? true;
    case "consent":
      return person.agreed;
    case null:
      return false;
  }
}
