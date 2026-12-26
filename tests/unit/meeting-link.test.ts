import { describe, expect, it } from "vitest";

import { optionalMeetingLinkSchema, parseMeetingLink } from "@/lib/meeting-link";

describe("parseMeetingLink", () => {
  it.each([
    "https://meet.google.com/abc-defg-hij",
    "https://zoom.us/j/123456789?pwd=a1",
    "https://us02web.zoom.us/j/123",
    "https://company.zoom.com/j/123",
    "https://teams.microsoft.com/l/meetup-join/19%3ameeting",
    "https://teams.live.com/meet/1",
    "  HTTPS://MEET.GOOGLE.COM/abc  ",
  ])("accepts %s", (link) => {
    expect(parseMeetingLink(link)).toMatch(/^https:\/\//);
  });

  it.each([
    "http://meet.google.com/abc",
    "https://meet.google.com.evil.com/abc",
    "https://evilzoom.us/j/1",
    "https://zoom.us.evil.com/j/1",
    "https://google.com/abc",
    "https://evil.com/meet.google.com",
    "https://evil.com\\@meet.google.com/abc",
    "https://meet.google.com@evil.com/abc",
    "https://user:pass@meet.google.com/abc",
    "https://meet.google.com:8443/abc",
    "https://mееt.google.com/abc",
    "javascript:alert(1)",
    "meet.google.com/abc",
    "",
  ])("refuses %s", (link) => {
    expect(parseMeetingLink(link)).toBeNull();
  });

  it("lets a form leave the field empty, and refuses a wrong link", () => {
    expect(optionalMeetingLinkSchema.parse("")).toBe("");
    expect(optionalMeetingLinkSchema.parse(undefined)).toBeUndefined();
    expect(optionalMeetingLinkSchema.safeParse("https://evil.com").success).toBe(false);
  });
});
