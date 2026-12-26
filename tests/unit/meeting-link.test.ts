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
    "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d",
    "https://zoom.us/my/some.name",
    "https://zoom.us/wc/join/123456789",
    "https://meet.google.com/lookup/abc123",
    "https://meet.google.com/abc-defg-hij?authuser=1",
    "  HTTPS://MEET.GOOGLE.COM/abc-defg-hij  ",
  ])("accepts %s", (link) => {
    expect(parseMeetingLink(link)).toMatch(/^https:\/\//);
  });

  it.each([
    "http://meet.google.com/abc-defg-hij",
    "https://meet.google.com.evil.com/abc-defg-hij",
    "https://evilzoom.us/j/1",
    "https://zoom.us.evil.com/j/1",
    "https://google.com/abc",
    "https://evil.com/meet.google.com",
    "https://evil.com\\@meet.google.com/abc-defg-hij",
    "https://meet.google.com@evil.com/abc-defg-hij",
    "https://user:pass@meet.google.com/abc-defg-hij",
    "https://meet.google.com:8443/abc-defg-hij",
    "https://mееt.google.com/abc-defg-hij",
    // Pages of the same services that are not a meeting, or that forward elsewhere.
    "https://meet.google.com/",
    "https://meet.google.com/linkredirect?dest=https://evil.com",
    "https://zoom.us/",
    "https://zoom.us/signin?next=https://evil.com",
    "https://teams.microsoft.com/dl/launcher/launcher.html?url=https://evil.com",
    "javascript:alert(1)",
    "meet.google.com/abc-defg-hij",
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
