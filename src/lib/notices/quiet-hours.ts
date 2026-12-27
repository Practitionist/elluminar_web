/**
 * The hours in which a person wants no messages, and the moment of the daily summary. Only arithmetic; what people chose is
 * read in `./settings.ts`, and which kinds may wait is in `./kinds.ts`. Used in the browser too.
 */

/** Minutes after midnight in the person's time zone. */
export type QuietHours = { from: number; until: number };

const MINUTE = 60_000;
const DAY_MINUTES = 1_440;

/** For everybody who has not chosen otherwise, and for an address without an account. */
export const DEFAULT_QUIET_HOURS: QuietHours | null = { from: 22 * 60, until: 8 * 60 };
/** An email lives 24 hours, so there must be time left in which it can go out. A SQL CHECK holds the same. */
export const LONGEST_QUIET_MINUTES = 16 * 60;
export const SUMMARY_MINUTE = 8 * 60;
const INDIA = "Asia/Kolkata";

export function isQuietHours({ from, until }: QuietHours): boolean {
  const isMinute = (value: number) => Number.isInteger(value) && value >= 0 && value < DAY_MINUTES;
  const length = (until - from + DAY_MINUTES) % DAY_MINUTES;
  return isMinute(from) && isMinute(until) && length > 0 && length <= LONGEST_QUIET_MINUTES;
}

/** The time zone of an account, or India's when it holds none that exists. Any text can be stored there. */
export function zoneOf(timezone: string | null | undefined): string {
  try {
    if (timezone) {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
      return timezone;
    }
  } catch {
    // Not a time zone.
  }
  return INDIA;
}

/** Old spellings that browsers still give for places that have another name today. */
const NEW_SPELLING: Record<string, string> = {
  "Asia/Calcutta": INDIA,
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Europe/Kiev": "Europe/Kyiv",
  "America/Godthab": "America/Nuuk",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "Atlantic/Faeroe": "Atlantic/Faroe",
};

/** A time zone as a person reads it: "India (IST)", "New York (America)". */
export function zoneName(zone: string): string {
  const today = NEW_SPELLING[zone] ?? zone;
  if (today === INDIA) return "India (IST)";
  const [area = "", ...place] = today.replaceAll("_", " ").split("/");
  return place.length > 0 ? `${place.at(-1)} (${area})` : area;
}

/** How far the clocks of a zone are ahead of UTC at this moment, in minutes. */
function offsetAt(at: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(at);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)!.value);
  const wall = Date.UTC(read("year"), read("month") - 1, read("day"), read("hour"), read("minute"));
  return Math.round((wall - Math.floor(at.getTime() / MINUTE) * MINUTE) / MINUTE);
}

/** The day of the zone's calendar, as a number, and the minute of that day. */
export function localTime(at: Date, zone: string) {
  const minutes = Math.floor(at.getTime() / MINUTE) + offsetAt(at, zone);
  const day = Math.floor(minutes / DAY_MINUTES);
  return { day, minute: minutes - day * DAY_MINUTES };
}

/**
 * The moment that clocks in the zone show this minute of this day: the first one when a clock change repeats it, and the one
 * after it when a clock change skips it.
 */
export function momentOf(day: number, minute: number, zone: string): Date {
  const wall = (day * DAY_MINUTES + minute) * MINUTE;
  // The offsets before and after a change on that day.
  const moments = [-1, 1]
    .map((side) => new Date(wall - offsetAt(new Date(wall + side * DAY_MINUTES * MINUTE), zone) * MINUTE))
    .sort((a, b) => a.getTime() - b.getTime());
  const shown = moments.find((at) => {
    const there = localTime(at, zone);
    return there.day === day && there.minute === minute;
  });
  return shown ?? moments[1]!;
}

/** When the quiet time ends that this moment is in, or null outside of it. The first quiet minute is in it, the last end is not. */
export function quietUntil(at: Date, quiet: QuietHours | null, zone: string): Date | null {
  if (!quiet) return null;
  const today = localTime(at, zone).day;
  // Compared as moments and not as clock times, so that a clock change in the night opens no gap and no second quiet time.
  for (const day of [today - 1, today]) {
    const end = momentOf(quiet.from > quiet.until ? day + 1 : day, quiet.until, zone);
    if (momentOf(day, quiet.from, zone) <= at && at < end) return end;
  }
  return null;
}

/** The next daily summary after this moment: at 08:00, or when the quiet time ends that 08:00 is in. */
export function nextSummary(at: Date, quiet: QuietHours | null, zone: string): Date {
  const today = localTime(at, zone).day;
  for (let day = today - 1; ; day += 1) {
    const eight = momentOf(day, SUMMARY_MINUTE, zone);
    const moment = quietUntil(eight, quiet, zone) ?? eight;
    if (moment > at) return moment;
  }
}

export type Person = { quiet: QuietHours | null; zone: string; summary: boolean };
/** What `./kinds.ts` says about a kind in quiet hours. */
export type Patience = "now" | { leaves: number };

/**
 * How long a message waits, or null when it goes out now. It never waits so long that less of its use is left than its kind
 * asks for (`leaves`, in minutes): then it goes out at once, also at night.
 */
export function waitsUntil(
  message: { usefulUntil: Date; patience: Patience; forSummary: boolean },
  person: Person,
  at: Date,
): { until: Date; summary: boolean } | null {
  if (message.patience === "now") return null;
  const last = message.usefulUntil.getTime() - message.patience.leaves * MINUTE;
  if (person.summary && message.forSummary) {
    const until = nextSummary(at, person.quiet, person.zone);
    if (until.getTime() <= last) return { until, summary: true };
  }
  const until = quietUntil(at, person.quiet, person.zone);
  return until && until.getTime() <= last ? { until, summary: false } : null;
}

/** "22:00". */
export const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
