/**
 * "Add to calendar" for a live class or a project kickoff: an .ics file and a Google Calendar link.
 * Ported from `lib/appointments/ics.ts` in familiarise_web. Times are UTC (`Z`), which every
 * calendar converts to the reader's zone.
 */

export interface CalendarEvent {
  /** Stays the same for the life of the event, so a later file replaces the earlier entry. */
  uid: string;
  /** Grows with every change to the event. */
  sequence: number;
  title: string;
  startsAt: Date;
  endsAt: Date;
  description?: string;
  /** Where to join. */
  url?: string | null;
}

/** A UTC date-time in the basic format calendars read, e.g. `20261107T093000Z`. */
export function stamp(date: Date): string {
  return date
    .toISOString()
    .replaceAll(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/** RFC 5545 §3.3.11 text escaping. */
function escapeText(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll(";", String.raw`\;`)
    .replaceAll(",", String.raw`\,`)
    .replaceAll(/\r\n|\r|\n/g, String.raw`\n`);
}

/** A link saved before meeting links were checked: kept when it is a web link, re-encoded. */
function webLink(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

const MAX_LINE_OCTETS = 75;

/** RFC 5545 §3.1: split a content line over 75 octets with CRLF + space, never inside a character. */
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    // A continuation line spends one octet on its leading space.
    const limit = parts.length === 0 ? MAX_LINE_OCTETS : MAX_LINE_OCTETS - 1;
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

/** The description with the meeting link in it, which most calendar apps show and `URL` does not. */
function details(event: CalendarEvent): string {
  const link = webLink(event.url);
  return [event.description, link ? `Join: ${link}` : null].filter(Boolean).join("\n");
}

export function buildIcs(event: CalendarEvent, now = new Date()): string {
  const link = webLink(event.url);
  const text = details(event);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Elluminar//Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-TIMEZONE:Asia/Kolkata",
    "BEGIN:VEVENT",
    `UID:${event.uid}@elluminar`,
    `SEQUENCE:${event.sequence}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(event.startsAt)}`,
    `DTEND:${stamp(event.endsAt)}`,
    `SUMMARY:${escapeText(event.title)}`,
    ...(text ? [`DESCRIPTION:${escapeText(text)}`] : []),
    ...(link ? [`LOCATION:${escapeText(link)}`, `URL:${link}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  // RFC 5545 lines end in CRLF.
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

export function googleCalendarUrl(event: CalendarEvent): string {
  const link = webLink(event.url);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates: `${stamp(event.startsAt)}/${stamp(event.endsAt)}`,
  });
  const text = details(event);
  if (text) params.set("details", text);
  if (link) params.set("location", link);
  return `https://calendar.google.com/calendar/render?${params}`;
}

/** How long a call with a mentor can be joined and is in the calendar, a kickoff as well as a defense. */
export const KICKOFF_MS = 60 * 60 * 1000;

/** Seconds from creation to the last change: 0 at first, larger after every reschedule. */
const sequenceOf = (row: { createdAt: Date; updatedAt: Date }) =>
  Math.max(0, Math.floor((row.updatedAt.getTime() - row.createdAt.getTime()) / 1000));

/** `joinUrl` is our join address (`classJoinUrl`), so a shared or old entry never holds the meeting link. */
export function liveClassEvent(
  session: {
    id: string;
    title: string;
    scheduledStartAt: Date;
    scheduledEndAt: Date;
    createdAt: Date;
    updatedAt: Date;
  },
  joinUrl: string,
): CalendarEvent {
  return {
    uid: `class-${session.id}`,
    sequence: sequenceOf(session),
    title: session.title,
    startsAt: session.scheduledStartAt,
    endsAt: session.scheduledEndAt,
    url: joinUrl,
  };
}

/** `joinUrl` is our join address (`kickoffJoinUrl`), so an old or shared entry never holds the meeting link. */
export function kickoffEvent(
  run: {
    id: string;
    mentorKickoffAt: Date;
    createdAt: Date;
    updatedAt: Date;
    project: { product: { title: string } };
  },
  joinUrl: string,
): CalendarEvent {
  return {
    uid: `kickoff-${run.id}`,
    sequence: sequenceOf(run),
    title: `Kickoff: ${run.project.product.title}`,
    startsAt: run.mentorKickoffAt,
    endsAt: new Date(run.mentorKickoffAt.getTime() + KICKOFF_MS),
    url: joinUrl,
  };
}

/** One entry for each project, so a new time replaces the old one. `joinUrl` is our join address (`defenseJoinUrl`). */
export function defenseEvent(
  run: { id: string; createdAt: Date; project: { product: { title: string } } },
  call: { scheduledStartAt: Date; updatedAt: Date },
  joinUrl: string,
): CalendarEvent {
  return {
    uid: `defense-${run.id}`,
    sequence: sequenceOf({ createdAt: run.createdAt, updatedAt: call.updatedAt }),
    title: `Live defense: ${run.project.product.title}`,
    startsAt: call.scheduledStartAt,
    endsAt: new Date(call.scheduledStartAt.getTime() + KICKOFF_MS),
    url: joinUrl,
  };
}
