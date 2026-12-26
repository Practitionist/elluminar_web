import { describe, expect, it } from "vitest";

import { buildIcs, googleCalendarUrl, kickoffEvent, liveClassEvent } from "@/lib/calendar";

const session = {
  id: "s1",
  title: "Design; scale, and\\or\r\nmore",
  scheduledStartAt: new Date("2027-01-12T04:30:00Z"),
  scheduledEndAt: new Date("2027-01-12T06:00:00Z"),
  joinUrl: "https://meet.google.com/abc-defg-hij",
  createdAt: new Date("2027-01-01T00:00:00Z"),
  updatedAt: new Date("2027-01-01T00:00:00Z"),
};

/** Undoes the folding, to read whole lines. */
const lines = (ics: string) => ics.replaceAll("\r\n ", "").split("\r\n");

describe("the calendar file", () => {
  const ics = buildIcs(liveClassEvent(session), new Date("2027-01-02T00:00:00Z"));

  it("has UTC times, escaped text and short CRLF lines", () => {
    expect(lines(ics)).toContain("DTSTART:20270112T043000Z");
    expect(lines(ics)).toContain("DTEND:20270112T060000Z");
    expect(lines(ics)).toContain(String.raw`SUMMARY:Design\; scale\, and\\or\nmore`);
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });

  it("keeps the UID and raises SEQUENCE when the class is moved", () => {
    const moved = buildIcs(
      liveClassEvent({ ...session, updatedAt: new Date("2027-01-03T00:00:00Z") }),
    );
    expect(lines(ics)).toContain("UID:class-s1@elluminar");
    expect(lines(ics)).toContain("SEQUENCE:0");
    expect(lines(moved)).toContain("UID:class-s1@elluminar");
    expect(lines(moved)).toContain("SEQUENCE:172800");
  });

  it("drops a stored link that is not a web link, and cannot be broken by one with a newline", () => {
    const bad = buildIcs(liveClassEvent({ ...session, joinUrl: "javascript:alert(1)" }));
    expect(bad).not.toContain("javascript");
    const injected = buildIcs(
      liveClassEvent({ ...session, joinUrl: "https://a.test/x\r\nSTATUS:CANCELLED" }),
    );
    expect(lines(injected)).not.toContain("STATUS:CANCELLED");
  });
});

describe("the Google Calendar link", () => {
  it("carries the times and the link", () => {
    const url = new URL(googleCalendarUrl(liveClassEvent(session)));
    expect(url.origin).toBe("https://calendar.google.com");
    expect(url.searchParams.get("dates")).toBe("20270112T043000Z/20270112T060000Z");
    expect(url.searchParams.get("location")).toBe(session.joinUrl);
  });
});

describe("a kickoff entry", () => {
  it("lasts an hour and carries the join address it is given", () => {
    const join = "https://app.test/join/kickoff/r1";
    const at = new Date("2027-01-12T04:30:00Z");
    const run = { id: "r1", mentorKickoffAt: at, createdAt: at, updatedAt: at, project: { title: "P" } };
    const ics = lines(buildIcs(kickoffEvent(run, join)));
    expect(ics).toContain("DTEND:20270112T053000Z");
    expect(ics).toContain(`URL:${join}`);
  });
});
