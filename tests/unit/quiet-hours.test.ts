import { describe, expect, it } from "vitest";

import { summaryContent } from "@/lib/email/daily-summary";
import { type Kind, NOTICE_KINDS, type NoticeKind, patienceOf } from "@/lib/notices/kinds";
import {
  clock,
  DEFAULT_QUIET_HOURS,
  isQuietHours,
  localTime,
  nextSummary,
  type Person,
  quietUntil,
  waitsUntil,
  zoneName,
  zoneOf,
} from "@/lib/notices/quiet-hours";

const INDIA = "Asia/Kolkata";
const NIGHT = DEFAULT_QUIET_HOURS;
const hours = (from: number, until: number) => ({ from: from * 60, until: until * 60 });
/** A time in India. */
const ist = (time: string) => new Date(`${time}+05:30`);
const utc = (time: string) => new Date(`${time}Z`);

describe("the time zone of an account", () => {
  it.each([
    ["Asia/Kolkata", INDIA],
    ["America/New_York", "America/New_York"],
    ["Mars/Olympus", INDIA],
    ["", INDIA],
    ["<script>", INDIA],
    [null, INDIA],
    [undefined, INDIA],
  ])("%s counts as %s", (stored, zone) => {
    expect(zoneOf(stored)).toBe(zone);
  });

  it.each([
    ["Asia/Kolkata", "India (IST)"],
    ["Asia/Calcutta", "India (IST)"],
    ["Europe/Kiev", "Kyiv (Europe)"],
    ["America/New_York", "New York (America)"],
    ["America/Argentina/Buenos_Aires", "Buenos Aires (America)"],
    ["UTC", "UTC"],
  ])("%s is called %s on the page", (zone, name) => expect(zoneName(zone)).toBe(name));

  it("reads the day and minute there, with half and quarter hours", () => {
    const at = utc("2027-01-10T18:29:00");
    const { day } = localTime(at, "UTC");
    expect(localTime(at, INDIA)).toEqual({ day, minute: 23 * 60 + 59 });
    expect(localTime(utc("2027-01-10T18:30:00"), INDIA)).toEqual({ day: day + 1, minute: 0 });
    expect(localTime(at, "Asia/Kathmandu")).toEqual({ day: day + 1, minute: 14 });
    expect(localTime(at, "America/St_Johns")).toEqual({ day, minute: 14 * 60 + 59 });
  });
});

describe("quiet hours", () => {
  it.each([
    // At night until 08:00 of the right day, on both sides of midnight; the first minute is in, the last is out.
    ["2027-01-10T21:59:59", null],
    ["2027-01-10T22:00:00", "2027-01-11T08:00:00"],
    ["2027-01-10T23:59:59", "2027-01-11T08:00:00"],
    ["2027-01-11T00:00:00", "2027-01-11T08:00:00"],
    ["2027-01-11T07:59:59", "2027-01-11T08:00:00"],
    ["2027-01-11T08:00:00", null],
    ["2026-12-31T22:30:00", "2027-01-01T08:00:00"],
  ])("from 22:00 to 08:00: %s waits until %s", (at, until) => {
    expect(quietUntil(ist(at), NIGHT, INDIA)).toEqual(until && ist(until));
  });

  it("can lie within one day, end at midnight, or be off", () => {
    const afternoon = { from: 13 * 60 + 30, until: 15 * 60 };
    expect(quietUntil(ist("2027-01-10T13:29:00"), afternoon, INDIA)).toBeNull();
    expect(quietUntil(ist("2027-01-10T13:30:00"), afternoon, INDIA)).toEqual(ist("2027-01-10T15:00:00"));
    expect(quietUntil(ist("2027-01-10T15:00:00"), afternoon, INDIA)).toBeNull();
    expect(quietUntil(ist("2027-01-10T23:00:00"), hours(20, 0), INDIA)).toEqual(ist("2027-01-11T00:00:00"));
    expect(quietUntil(ist("2027-01-11T00:00:00"), hours(20, 0), INDIA)).toBeNull();
    expect(quietUntil(ist("2027-01-10T23:00:00"), null, INDIA)).toBeNull();
  });

  it("follow the person's own clock, also when it changes in the night", () => {
    const zone = "America/New_York";
    expect(quietUntil(utc("2027-01-11T04:00:00"), NIGHT, zone)).toEqual(utc("2027-01-11T13:00:00"));
    // The clocks go forward on 14 March and back on 7 November 2027.
    expect(quietUntil(utc("2027-03-14T04:00:00"), NIGHT, zone)).toEqual(utc("2027-03-14T12:00:00"));
    expect(quietUntil(utc("2027-11-07T03:00:00"), NIGHT, zone)).toEqual(utc("2027-11-07T13:00:00"));
    // 02:30 does not exist that night.
    expect(quietUntil(utc("2027-03-14T04:00:00"), { from: 1320, until: 150 }, zone)).toEqual(utc("2027-03-14T07:30:00"));
  });

  it("have one end when a clock change skips or repeats it", () => {
    const skipped = { from: 1_320, until: 150 };
    const zone = "America/New_York";
    // 03:00 there, half an hour before the end that 02:30 became.
    expect(quietUntil(utc("2027-03-14T07:00:00"), skipped, zone)).toEqual(utc("2027-03-14T07:30:00"));
    expect(quietUntil(utc("2027-03-14T07:30:00"), skipped, zone)).toBeNull();
    // 01:30 comes twice in London on 31 October. The first one ends it.
    const repeated = { from: 0, until: 90 };
    const at = (time: string) => quietUntil(utc(`2027-10-31T${time}`), repeated, "Europe/London");
    expect(at("00:15:00")).toEqual(utc("2027-10-31T00:30:00"));
    expect([at("00:30:00"), at("00:45:00"), at("01:00:00"), at("01:15:00")]).toEqual([null, null, null, null]);
  });

  it.each([
    [hours(22, 8), true],
    [hours(8, 0), true],
    [hours(22, 22), false],
    [hours(8, 7), false],
    [{ from: -1, until: 60 }, false],
    [{ from: 0, until: 1440 }, false],
    [{ from: 0.5, until: 60 }, false],
  ])("%o can be chosen: %s", (quiet, allowed) => expect(isQuietHours(quiet)).toBe(allowed));

  it("are written like a clock", () => expect([0, 510, 1320].map(clock)).toEqual(["00:00", "08:30", "22:00"]));
});

describe("the daily summary", () => {
  it.each([
    ["2027-01-10T07:59:00", NIGHT, "2027-01-10T08:00:00"],
    ["2027-01-10T08:00:00", NIGHT, "2027-01-11T08:00:00"],
    ["2027-01-10T23:00:00", null, "2027-01-11T08:00:00"],
    // Who sleeps longer gets it when they wake.
    ["2027-01-10T08:30:00", hours(23, 10), "2027-01-10T10:00:00"],
    ["2027-01-10T10:00:00", hours(23, 10), "2027-01-11T10:00:00"],
    ["2027-01-10T23:30:00", hours(8, 0), "2027-01-11T00:00:00"],
  ])("after %s with %o comes at %s", (at, quiet, moment) => {
    expect(nextSummary(ist(at), quiet, INDIA)).toEqual(ist(moment));
  });

  it("names each email with its own link, and no link to somewhere else", () => {
    const app = "https://site.test";
    expect(
      summaryContent(
        [
          { subject: "Due on 12 Jan", text: `Hand in.\n\nOpen: ${app}/learn/projects/1` },
          { subject: "New message", text: "See https://evil.test/x" },
        ],
        app,
      ),
    ).toEqual({
      subject: "Your daily summary: 2 messages",
      text: `This is what waited for you:\n\nDue on 12 Jan\n${app}/learn/projects/1\n\nNew message`,
    });
  });
});

describe("how long a message waits", () => {
  const person = (more: Partial<Person> = {}): Person => ({ quiet: NIGHT, zone: INDIA, summary: false, ...more });
  const wait = (kind: NoticeKind, at: string, usefulUntil: string, who = person()) =>
    waitsUntil({ usefulUntil: ist(usefulUntil), patience: patienceOf(kind), forSummary: true }, who, ist(at));
  const morning = { until: ist("2027-01-11T08:00:00"), summary: false };

  it.each([
    // kind, now, useful until, waits
    ["chat-message", "2027-01-10T23:00:00", "2027-01-11T23:00:00", true],
    ["due-soon", "2027-01-11T05:30:00", "2027-01-11T09:00:00", true],
    // Its day would be over by the morning.
    ["due-soon", "2027-01-11T05:30:00", "2027-01-11T08:15:00", false],
    // A class at 08:30 is told at once; a kickoff in the afternoon is not.
    ["class-reminder", "2027-01-11T07:15:00", "2027-01-11T08:30:00", false],
    ["class-reminder", "2027-01-11T07:45:00", "2027-01-11T09:00:00", true],
    ["class-reminder", "2027-01-10T23:00:00", "2027-01-11T17:00:00", true],
    // A moved class tonight or tomorrow morning; one in the afternoon can wait.
    ["class-change", "2027-01-10T22:30:00", "2027-01-10T23:30:00", false],
    ["class-change", "2027-01-10T22:30:00", "2027-01-11T11:00:00", false],
    ["class-change", "2027-01-10T22:30:00", "2027-01-11T15:00:00", true],
    ["sign-in", "2027-01-10T23:00:00", "2027-01-11T23:00:00", false],
    ["staff", "2027-01-10T23:00:00", "2027-01-11T23:00:00", false],
    ["payment", "2027-01-10T23:00:00", "2027-01-11T23:00:00", true],
    ["chat-message", "2027-01-10T21:00:00", "2027-01-11T21:00:00", false],
  ] as const)("%s at %s, of use until %s, waits: %s", (kind, at, until, waits) => {
    expect(wait(kind, at, until)).toEqual(waits ? morning : null);
  });

  it("does not wait when its reader has just asked for it", () => {
    expect([patienceOf("payment", true), patienceOf("notify-me", true)]).toEqual(["now", "now"]);
    expect(patienceOf("chat-message", true)).toEqual(patienceOf("chat-message"));
  });

  it("waits for the summary by day too, unless it would come too late", () => {
    const daily = person({ summary: true });
    expect(wait("chat-message", "2027-01-10T14:00:00", "2027-01-11T14:00:00", daily)).toEqual({
      ...morning,
      summary: true,
    });
    expect(wait("class-reminder", "2027-01-10T14:00:00", "2027-01-10T15:00:00", daily)).toBeNull();
    // Too late for the summary, which comes at ten, and still quiet.
    const lateRiser = person({ summary: true, quiet: hours(23, 10) });
    expect(wait("chat-message", "2027-01-11T00:00:00", "2027-01-11T10:15:00", lateRiser)).toBeNull();
    expect(
      waitsUntil(
        { usefulUntil: ist("2027-01-11T14:00:00"), patience: patienceOf("chat-message"), forSummary: false },
        daily,
        ist("2027-01-10T14:00:00"),
      ),
    ).toBeNull();
  });

  it("is said by every kind, and the compiler asks a new one", () => {
    // @ts-expect-error a kind says what happens in quiet hours
    const wrong: Kind = { label: "New", app: "always", email: null };
    expect(wrong).toBeDefined();
    const never = (Object.keys(NOTICE_KINDS) as NoticeKind[]).filter((kind) => patienceOf(kind) === "now");
    expect(never).toEqual(["sign-in", "invitation", "case", "staff"]);
  });
});
